import argparse, http.server, importlib.util, json, os, pathlib, socket, subprocess, tempfile, threading, unittest
from unittest.mock import patch
import scan

class UnitTests(unittest.TestCase):
    def test_master_sort_and_relative(self):
        p=scan.parse_playlist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=1920x1080\n../hd.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=50,RESOLUTION=1280x720\n720.m3u8','https://a.test/live/index.m3u8')
        self.assertEqual(p['variants'][0]['url'],'https://a.test/live/720.m3u8')
    def test_media_map(self):
        p=scan.parse_playlist('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\none.m4s','https://a.test/live/')
        self.assertEqual(p['segments'][0]['init'],'https://a.test/live/init.mp4')
    def test_reject(self):
        for text in ('<html>200 OK</html>','#EXTM3U\n#EXT-X-TARGETDURATION:6', '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"', '#EXTM3U\n#EXT-X-BYTERANGE:123'):
            with self.assertRaises(scan.ScanError):scan.parse_playlist(text,'https://a.test/')
        for url in ('file:///etc/passwd','https://user:pass@a.test/v','https://a.test/v\n#EXTINF:bad'):
            with self.assertRaises(scan.ScanError):scan.safe_url(url)
    def test_codec(self):
        c=scan.codec_info({'streams':[{'codec_type':'video','codec_name':'h264','width':1280,'height':720},{'codec_type':'audio','codec_name':'aac'}]})
        self.assertEqual(c['height'],720)
        with self.assertRaises(scan.ScanError):scan.codec_info({'streams':[{'codec_type':'video'}]})
    def test_authorization(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/'source.json';p.write_text(json.dumps({'sources':[{'name':'a','url':'https://a.test/'}]}))
            with self.assertRaises(scan.ScanError):scan.load_sources(p)
    def test_limit_dedupe_ranking(self):
        rows=[{'name':'a','group':'g','valid':True,'score':i,'url':'https://a.test/'+str(i)} for i in range(8)]
        rows.append(rows[-1])
        with tempfile.TemporaryDirectory() as d:
            scan.export(rows,pathlib.Path(d));x=json.loads((pathlib.Path(d)/'home-tv.json').read_text())
            self.assertEqual(x['items'][0]['urls'],['https://a.test/7','https://a.test/6','https://a.test/5','https://a.test/4'])
    def test_mapped_ipv6_not_native(self):
        with tempfile.TemporaryDirectory() as d:
            dest=pathlib.Path(d)/'body';dest.write_bytes(b'x')
            response=argparse.Namespace(returncode=0,stdout=json.dumps({'http_code':200,'remote_ip':'::ffff:198.18.0.1'}),stderr='')
            with patch('scan.subprocess.run',return_value=response):
                with self.assertRaisesRegex(scan.ScanError,'not evidence of native IPv6'):scan.fetch('https://a.test',6,2,100,dest)
    def test_timeout(self):
        with patch('scan.subprocess.run',side_effect=subprocess.TimeoutExpired('curl',1)):
            with self.assertRaisesRegex(scan.ScanError,'timeout'):scan.fetch('https://a.test',4,1,100,pathlib.Path('/unused'))

class IntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ffmpeg=os.environ.get('TEST_FFMPEG','ffmpeg'); cls.ffprobe=os.environ.get('TEST_FFPROBE','ffprobe')
        if not scan.shutil.which(cls.ffmpeg) or not scan.shutil.which(cls.ffprobe):raise unittest.SkipTest('Set TEST_FFMPEG and TEST_FFPROBE')
        cls.temp=tempfile.TemporaryDirectory();cls.root=pathlib.Path(cls.temp.name)
        subprocess.run([cls.ffmpeg,'-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc=size=1280x720:rate=10','-f','lavfi','-i','sine=frequency=1000:sample_rate=44100','-t','3','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-g','10','-c:a','aac','-f','hls','-hls_time','1','-hls_list_size','0',str(cls.root/'live.m3u8')],check=True)
        root=cls.root
        class Handler(http.server.SimpleHTTPRequestHandler):
            def __init__(self,*a,**k):super().__init__(*a,directory=str(root),**k)
            def log_message(self,*a):pass
            def do_GET(self):
                if self.path=='/redirect':self.send_response(302);self.send_header('Location','/live.m3u8');self.end_headers();return
                if self.path=='/403':self.send_error(403);return
                if self.path=='/html':self.send_response(200);self.end_headers();self.wfile.write(b'<html>not media</html>');return
                super().do_GET()
        cls.handler=Handler;cls.server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
        cls.args=argparse.Namespace(timeout=5,segment_mb=16,ffprobe=cls.ffprobe)
    @classmethod
    def tearDownClass(cls):cls.server.shutdown();cls.server.server_close();cls.temp.cleanup()
    def entry(self,path,port=None,host='127.0.0.1'):
        return {'name':'synthetic','url':'http://'+host+':'+str(port or self.server.server_port)+path,'authorization':{'basis':'user-authorized','evidence':'locally generated synthetic video'}}
    def test_302_actual_segments_and_ffprobe(self):
        r=scan.check(self.entry('/redirect'),4,self.args)
        self.assertTrue(r['valid'],r);self.assertEqual(r['sampled_segments'],2);self.assertTrue(r['safari_preferred']);self.assertEqual(r['codecs']['height'],720)
        self.assertEqual(r['traces'][0]['redirects'],1)
    def test_403_404_and_html(self):
        for path in ('/403','/404','/html'):
            self.assertFalse(scan.check(self.entry(path),4,self.args)['valid'])
    def test_segment_404(self):
        (self.root/'broken.m3u8').write_text('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nmissing.ts')
        self.assertFalse(scan.check(self.entry('/broken.m3u8'),4,self.args)['valid'])
    def test_fake_segment(self):
        (self.root/'fake.ts').write_bytes(b'<html>'+b'X'*500)
        (self.root/'fake.m3u8').write_text('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nfake.ts')
        self.assertFalse(scan.check(self.entry('/fake.m3u8'),4,self.args)['valid'])
    def test_ipv6(self):
        class V6(http.server.ThreadingHTTPServer):address_family=socket.AF_INET6
        try: server=V6(('::1',0),self.handler)
        except OSError as e:self.skipTest(str(e))
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
        try:
            r=scan.check(self.entry('/redirect',server.server_port,'[::1]'),6,self.args)
            self.assertTrue(r['valid'],r);self.assertEqual(r['traces'][0]['peer_ip'],'::1')
        finally:server.shutdown();server.server_close()

if __name__=='__main__':unittest.main(verbosity=2)
