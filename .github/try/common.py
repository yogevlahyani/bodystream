import json, re, subprocess, time, urllib.request, base64, os, xml.etree.ElementTree as ET
adb=lambda *a: subprocess.run(["adb",*a],capture_output=True,text=True)
sh=lambda *a: adb("shell",*a)
def nodes():
    for _ in range(6):
        sh("rm","-f","/sdcard/u.xml"); sh("uiautomator","dump","/sdcard/u.xml"); x=sh("cat","/sdcard/u.xml").stdout
        try: return [n.attrib for n in ET.fromstring(x).iter("node")]
        except ET.ParseError: time.sleep(1)
    return []
def look(label):
    for n in reversed(nodes()):
        if re.fullmatch(label,n["text"]) or re.fullmatch(label,n["content-desc"]):
            a,b,c,d=map(int,re.findall(r"\d+",n["bounds"]))
            if d>b and c>a: return (a+c)//2,(b+d)//2
def find(label,secs=40,swipe=None):
    end=time.time()+secs
    while time.time()<end:
        at=look(label)
        if at: return at
        wait=look("Wait")
        if wait and label!="Wait": sh("input","tap",str(wait[0]),str(wait[1]))
        if swipe: sh("input","swipe",*swipe); 
        time.sleep(1)
    shot("missing"); raise SystemExit(f"no {label}: "+str([n['text'] or n['content-desc'] for n in nodes()]))
def tap(label,**k): x,y=find(label,**k); sh("input","tap",str(x),str(y)); time.sleep(1.2)
i=0; prefix=""
def shot(n):
    global i; i+=1; os.makedirs("/tmp/shots",exist_ok=True)
    open(f"/tmp/shots/{prefix}{i:02}-{n}.png","wb").write(subprocess.run(["adb","exec-out","screencap","-p"],capture_output=True).stdout)
def call(p,b=None,t=None,raw=None,ct="application/json",method=None,head={}):
    r=urllib.request.Request("http://localhost:3000"+p,data=raw or (json.dumps(b).encode() if b is not None else None),method=method,headers={"Content-Type":ct,**head,**({"Authorization":"Bearer "+t} if t else {})})
    with urllib.request.urlopen(r) as a: return json.load(a), a.headers.get("set-auth-token")
