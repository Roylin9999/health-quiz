"""簡體版（lang=cn）的產品圖：從各國美安官網下載、縮成 480px 的 webp，放到 public/img/p/。已有的會跳過。
用法：在 repo 根目錄執行 python3 tools/fetch-product-images.py（需要 Pillow）"""
import re,subprocess,os,time,concurrent.futures as cf
from PIL import Image
J={}
os.makedirs('public/img/p',exist_ok=True)
s=open('public/index.html').read()
for x in re.findall(r'p:\d+,img:"([^"]+)"',s): J[x]="www.markettaiwan.com.tw"
dom={'hk':'www.markethongkong.com.hk','sg':'www.marketsingapore.com.sg','my':'www.marketmalaysia.com.my','id':'www.marketindonesia.id'}
for k,d in dom.items():
    for u in re.findall(r'"(https://cdn\.shopify\.com/[^"]+)"',open(f'public/products/{k}.json').read()): J.setdefault(u.split('?')[0].split('/')[-1],d)
def one(a):
    f,d=a; r='/tmp/hq-'+f; o='public/img/p/'+re.sub(r'\.\w+$','.webp',f)
    if os.path.exists(o): return
    for t in range(4):
        c=subprocess.run(["curl","-s","-m","20","-o",r,"-w","%{http_code}",f"https://{d}/cdn/shop/files/{f}?width=480"],capture_output=True,text=True).stdout
        if c=="200":
            Image.open(r).convert("RGBA" if f.lower().endswith("png") else "RGB").save(o,"WEBP",quality=80); return
        time.sleep(1.5*(t+1))
    return (f,d,c)
with cf.ThreadPoolExecutor(6) as e: bad=[x for x in e.map(one,J.items()) if x]
print(len(J),"張；失敗：",bad)
