#!/usr/bin/env python3
"""Collect candidates from a user-supplied authorized M3U, without guessing authorization."""
import argparse, json, pathlib, re
from scan import safe_url
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('m3u',type=pathlib.Path)
p.add_argument('--basis',required=True,choices=['public-license','official-permission','user-authorized'])
p.add_argument('--evidence',required=True,help='License/permission URL, or description of your authorization')
p.add_argument('--output',default='sources.json',type=pathlib.Path)
a=p.parse_args()
if a.basis!='user-authorized': safe_url(a.evidence)
if a.m3u.stat().st_size>2*1024*1024:p.error('Maximum M3U size: 2 MB')
sources=[];name=None;group='未分类'
for line in a.m3u.read_text(encoding='utf-8-sig').splitlines():
    line=line.strip()
    if line.startswith('#EXT-X-'):p.error('Input must be a channel M3U, not a media playlist')
    if line.startswith('#EXTINF:'):
        # Quoted metadata may contain commas.
        parts=re.split(r',(?=(?:[^\"]*\"[^\"]*\")*[^\"]*$)',line,maxsplit=1)
        name=parts[1].strip() if len(parts)>1 else None
        m=re.search(r'group-title="([^"]*)"',line)
        group=m.group(1) if m else '未分类'
    elif line and not line.startswith('#'):
        safe_url(line)
        sources.append({'name':name or '节目 '+str(len(sources)+1),'group':group,'url':line,
                        'authorization':{'basis':a.basis,'evidence':a.evidence}})
        name=None;group='未分类'
if not sources or len(sources)>2000:p.error('Need 1..2000 sources')
a.output.write_text(json.dumps({'sources':sources},ensure_ascii=False,indent=2),encoding='utf-8')
print('Prepared',len(sources),'candidates. Authorization is user-supplied, not automatically verified.')
