#!/usr/bin/env python3
"""On-demand, bounded HLS scanner. No third party Python packages."""
import argparse, concurrent.futures, datetime, ipaddress, json, os, pathlib, re, shutil, subprocess, tempfile, urllib.parse

class ScanError(Exception): pass

def safe_url(url):
    p = urllib.parse.urlsplit(url)
    if any(c.isspace() or ord(c)<32 for c in url) or p.scheme not in ('http', 'https') or not p.hostname or p.username or p.password:
        raise ScanError('Only HTTP(S) URLs without embedded credentials are allowed')
    return url

def fetch(url, family, timeout, limit, destination):
    safe_url(url)
    cmd = ['curl', '-q', '-' + str(family), '--noproxy', '*', '--silent', '--show-error', '--fail', '--location',
           '--max-redirs', '6', '--proto', '=http,https', '--proto-redir', '=http,https',
           '--connect-timeout', str(min(timeout, 8)), '--max-time', str(timeout),
           '--max-filesize', str(limit), '--output', str(destination),
           '--write-out', '%{json}', '--', url]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 3)
    except subprocess.TimeoutExpired as e: raise ScanError('HTTP timeout') from e
    if p.returncode:
        raise ScanError('HTTP fetch failed: ' + p.stderr.strip()[:350])
    if destination.stat().st_size > limit: raise ScanError('Response too large')
    try: info = json.loads(p.stdout)
    except ValueError as e: raise ScanError('curl %{json} requires curl 7.70+') from e
    if not 200 <= info.get('http_code', 0) < 300: raise ScanError('Non-success HTTP status')
    peer = info.get('remote_ip', '')
    address = ipaddress.ip_address(peer)
    if address.version != family: raise ScanError('Unexpected IP family')
    if family == 6 and address.ipv4_mapped is not None:
        raise ScanError('IPv4-mapped peer is not evidence of native IPv6 connectivity')
    info['transport_note'] = ('Public peer observed; ISP/VPN status still unverified' if address.is_global else 'Non-global/synthetic peer observed; direct public connectivity not established')
    return info

def attributes(line):
    return dict((m.group(1), m.group(2) if m.group(2) is not None else m.group(3))
                for m in re.finditer(r'([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))', line))

def parse_playlist(text, base):
    lines = [x.strip() for x in text.lstrip('\ufeff').splitlines() if x.strip()]
    if not lines or lines[0] != '#EXTM3U': raise ScanError('Not an M3U8 playlist')
    if any(x.startswith('#EXT-X-BYTERANGE') or (x.startswith('#EXT-X-MAP') and 'BYTERANGE=' in x) for x in lines):
        raise ScanError('Byte-range HLS not supported in v1')
    for line in lines:
        if line.startswith(('#EXT-X-KEY:', '#EXT-X-SESSION-KEY:')) and attributes(line).get('METHOD') != 'NONE':
            raise ScanError('Encrypted/DRM HLS excluded')
    variants, segments, init = [], [], None
    pending, duration = None, None
    for line in lines:
        if line.startswith('#EXT-X-STREAM-INF:'): pending = attributes(line)
        elif line.startswith('#EXT-X-MAP:'):
            init = urllib.parse.urljoin(base, attributes(line).get('URI', ''))
        elif line.startswith('#EXTINF:'):
            try: duration = float(line.split(':', 1)[1].split(',')[0])
            except ValueError: raise ScanError('Invalid segment duration')
        elif not line.startswith('#'):
            url = safe_url(urllib.parse.urljoin(base, line))
            if pending is not None:
                resolution = pending.get('RESOLUTION', '0x0').split('x')
                try: height = int(resolution[-1])
                except ValueError: height = 0
                variants.append({'url': url, 'height': height, 'audio': pending.get('AUDIO')})
                pending = None
            elif duration is not None:
                segments.append({'url': url, 'init': init, 'duration': duration})
                duration = None
    if variants: return {'variants': sorted(variants, key=lambda v: (abs(v['height']-720), v['height'] > 720))}
    if not segments or not any(x.startswith('#EXT-X-TARGETDURATION:') for x in lines):
        raise ScanError('No valid HLS media segments')
    return {'segments': segments}

def codec_info(data):
    streams = data.get('streams', [])
    videos = [s for s in streams if s.get('codec_type') == 'video']
    audios = [s for s in streams if s.get('codec_type') == 'audio']
    if not videos or not audios: raise ScanError('No complete video + audio stream detected')
    v, a = videos[0], audios[0]
    if not v.get('codec_name') or not a.get('codec_name') or not v.get('height'):
        raise ScanError('Incomplete codec metadata')
    return {'video': v['codec_name'], 'audio': a['codec_name'], 'width': v.get('width'), 'height': v['height']}

def check(entry, family, args):
    result = {'name': entry['name'], 'group': entry.get('group', '未分类'), 'input_url': entry['url'],
              'family': family, 'authorization': entry['authorization'], 'valid': False}
    traces = []
    try:
        with tempfile.TemporaryDirectory(prefix='home-tv-scan-') as folder:
            folder = pathlib.Path(folder)
            traces = []
            requests = 0
            def get(url, name, limit):
                nonlocal requests
                requests += 1
                if requests > 48: raise ScanError('Per-source request budget exceeded')
                dest = folder / name
                info = fetch(url, family, args.timeout, limit, dest)
                traces.append({'url': url, 'final_url': info['url_effective'], 'peer_ip': info['remote_ip'],
                               'http_status': info['http_code'], 'redirects': info.get('num_redirects', 0),
                               'transport_note': info.get('transport_note', 'unverified')})
                return dest, info['url_effective']
            def examine(url, depth=0):
                if depth > 4: raise ScanError('HLS nesting too deep')
                dest, final = get(url, 'playlist-'+str(len(traces)), 2*1024*1024)
                parsed = parse_playlist(dest.read_text(encoding='utf-8-sig'), final)
                if 'variants' in parsed:
                    failures=[]
                    playable=[]
                    for variant in parsed['variants'][:8]:
                        try: playable.append(examine(variant['url'], depth+1))
                        except (ScanError, UnicodeError) as e: failures.append(str(e))
                    if playable:
                        return max(playable,key=lambda v:(10000 if v[1]['video']=='h264' and v[1]['audio']=='aac' else 0)-abs(v[1]['height']-720))
                    raise ScanError('No playable variant: ' + '; '.join(failures)[-500:])
                # Download actual recent complete segments, never let ffprobe fetch the internet.
                # Probe independently so a corrupt second segment cannot pass on the first one's metadata.
                codecs=[]
                for index, segment in enumerate(parsed['segments'][-2:]):
                    prefix=b''
                    if segment['init']:
                        init, _ = get(segment['init'], 'init-'+str(len(traces)), 4*1024*1024)
                        prefix=init.read_bytes()
                    part, _ = get(segment['url'], 'segment-'+str(len(traces)), args.segment_mb*1024*1024)
                    if part.stat().st_size < 188: raise ScanError('Empty/truncated segment')
                    sample=folder / ('sample-'+str(index)+'.bin')
                    payload=prefix+part.read_bytes()
                    if not (payload[:1]==b'G' or payload[4:8] in (b'ftyp',b'styp',b'moof',b'moov')):
                        raise ScanError('Segment is not MPEG-TS or fragmented MP4')
                    sample.write_bytes(payload)
                    cmd=[args.ffprobe, '-v', 'error', '-protocol_whitelist', 'file',
                         '-show_streams', '-of', 'json', str(sample)]
                    try: p=subprocess.run(cmd,capture_output=True,text=True,timeout=args.timeout)
                    except subprocess.TimeoutExpired as e: raise ScanError('FFprobe timeout') from e
                    if p.returncode: raise ScanError('FFprobe rejected segment: '+p.stderr[-300:])
                    try: codecs.append(codec_info(json.loads(p.stdout)))
                    except ValueError as e: raise ScanError('Invalid FFprobe output') from e
                if any(c != codecs[0] for c in codecs): raise ScanError('Codec changes between segments')
                return final, codecs[0], len(codecs)
            final, codecs, samples = examine(entry['url'])
            preferred = codecs['video']=='h264' and codecs['audio']=='aac'
            result.update(valid=True, url=final, codecs=codecs, sampled_segments=samples,
                          score=(10000 if preferred else 0)-abs(codecs['height']-720), traces=traces,
                          safari_preferred=preferred)
    except (ScanError, OSError, UnicodeError, KeyError, ValueError) as e:
        result['reason']=str(e)
        result['traces']=traces
    return result

def load_sources(path):
    data=json.loads(pathlib.Path(path).read_text(encoding='utf-8'))
    sources=data.get('sources', [])
    if len(sources)>2000: raise ScanError('Maximum 2000 source entries')
    for s in sources:
        if not isinstance(s,dict) or not s.get('name'): raise ScanError('Each source needs a name')
        if not isinstance(s.get('name'),str) or not isinstance(s.get('group','未分类'),str):
            raise ScanError('Source name and group must be strings')
        safe_url(s.get('url',''))
        a=s.get('authorization',{})
        if a.get('basis') not in ('public-license','official-permission','user-authorized') or not a.get('evidence'):
            raise ScanError('Every source needs authorization basis and evidence; public URL alone is insufficient')
        if a['basis'] != 'user-authorized': safe_url(a['evidence'])
    return sources

def export(results, folder):
    folder.mkdir(parents=True,exist_ok=True)
    groups={}
    for r in results:
        if r['valid']: groups.setdefault(r['name'],[]).append(r)
    items=[]
    for name, rows in sorted(groups.items()):
        rows.sort(key=lambda r:r['score'],reverse=True)
        urls=[]
        for r in rows:
            if r['url'] not in urls: urls.append(r['url'])
        items.append({'name':name,'kind':'live','group':rows[0]['group'],'urls':urls[:4]})
    # Main + at most three backups; repeated names are merged by Home TV.
    lines=['#EXTM3U']
    for item in items:
        name=re.sub(r'[\r\n]',' ',item['name'])
        group=re.sub(r'["\r\n]',' ',item['group'])
        for url in item['urls']:
            lines.extend(['#EXTINF:-1 group-title="'+group+'",'+name,url])
    (folder/'channels.m3u').write_text('\n'.join(lines)+'\n',encoding='utf-8')
    (folder/'home-tv.json').write_text(json.dumps({'items':items,'favorites':[],'history':[]},ensure_ascii=False,indent=2),encoding='utf-8')
    return len(items)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--sources',default='sources.json');p.add_argument('--output',default='scan-output')
    p.add_argument('--timeout',type=int,default=15);p.add_argument('--workers',type=int,default=4)
    p.add_argument('--segment-mb',type=int,default=16);p.add_argument('--ffprobe',default='ffprobe')
    p.add_argument('--confirmed-telecom-no-vpn',action='store_true',help='Your attestation, not automatic ISP/VPN verification')
    args=p.parse_args()
    if not 1<=args.workers<=8 or not 1<=args.timeout<=60 or not 1<=args.segment_mb<=64:
        p.error('workers 1..8, timeout 1..60, segment-mb 1..64')
    if not args.confirmed_telecom_no_vpn:
        p.error('Confirm China Telecom home network and disable VPN/TUN/system proxy, then supply --confirmed-telecom-no-vpn')
    if not shutil.which('curl') or not shutil.which(args.ffprobe): p.error('curl and ffprobe are required; install FFmpeg first')
    try: sources=load_sources(args.sources)
    except (ScanError,OSError,ValueError) as e: p.error(str(e))
    if not sources: p.error('No authorized sources configured; no channels scanned')
    tasks=[(s,f) for s in sources for f in (4,6)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures=[pool.submit(check,s,f,args) for s,f in tasks]
        results=[]
        for future in concurrent.futures.as_completed(futures):
            r=future.result();results.append(r)
            print(r['name'], 'IPv'+str(r['family']), 'PASS' if r['valid'] else 'FAIL',flush=True)
    out=pathlib.Path(args.output);count=export(results,out)
    report={'time':datetime.datetime.now(datetime.timezone.utc).isoformat(),'network':'User-attested China Telecom home network, VPN disabled; not independently verified',
            'proxy_environment_ignored':True,'channels':count,'results':results,
            'limits':'Only sampled segments, no sustained playback guarantee. Separate-audio, byte-range, encrypted and DRM HLS may be excluded. IPv6-only playback on iPad requires IPv6 on iPad Wi-Fi too.'}
    (out/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print('Exported',count,'channels to',out)
    return 0 if count else 2

if __name__=='__main__': raise SystemExit(main())
