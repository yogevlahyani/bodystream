import json, re, subprocess, time, urllib.request, xml.etree.ElementTree as ET
adb=lambda *a: subprocess.run(["adb",*a],capture_output=True,text=True)
def nodes():
    for _ in range(5):
        adb("shell","uiautomator","dump","/sdcard/u.xml"); x=adb("shell","cat","/sdcard/u.xml").stdout
        try: return [n.attrib for n in ET.fromstring(x).iter("node")]
        except ET.ParseError: time.sleep(1)
def find(label,secs=40):
    for _ in range(secs//2):
        for n in reversed(nodes() or []):
            if re.fullmatch(label,n["text"]) or re.fullmatch(label,n["content-desc"]):
                a,b,c,d=map(int,re.findall(r"\d+",n["bounds"])); return (a+c)//2,(b+d)//2
        time.sleep(1)
    shot("missing"); raise SystemExit(f"no {label}: "+str([n['text'] or n['content-desc'] for n in nodes()]))
def tap(label): x,y=find(label); adb("shell","input","tap",str(x),str(y)); time.sleep(1)
def typ(label,t): tap(label); adb("shell","input","text",t); time.sleep(1); 
i=0
def shot(n):
    global i; i+=1; open(f"/tmp/shots/{i}-{n}.png","wb").write(subprocess.run(["adb","exec-out","screencap","-p"],capture_output=True).stdout)
subprocess.run(["mkdir","-p","/tmp/shots"])
adb("shell","settings","put","global","hide_error_dialogs","1"); time.sleep(30); tapped=[tap("Wait") for n in nodes() if n["text"]=="Wait"]; adb("shell","am","start","-n","ventures.mindware.watchdata.phone/.MainActivity")
find("Sign in",120); shot("sign-in"); tap("Create an account")
typ("Email","phone@example.com"); typ("Password, at least 12 characters","correcthorsebattery"); typ("Sign-up code","ci"); adb("shell","input","keyevent","111"); time.sleep(1); shot("sign-up"); tap("Create account")
find("Pair a watch",40); shot("home-empty")
def post(p,b,t=None,raw=None,ct="application/json"):
    r=urllib.request.Request("http://localhost:3000"+p,data=raw or json.dumps(b).encode(),headers={"Content-Type":ct,**({"Authorization":"Bearer "+t} if t else {})}); return json.load(urllib.request.urlopen(r))
c=post("/api/auth/device/code",{"client_id":"watch"})
typ("Code",c["user_code"]); adb("shell","input","keyevent","111"); time.sleep(1); tap("Pair"); find("Done.*",20)
s=post("/api/auth/device/token",{"client_id":"watch","device_code":c["device_code"],"grant_type":"urn:ietf:params:oauth:grant-type:device_code"})
d=post("/v1/devices",{"name":"Galaxy Watch Ultra"},s["access_token"])
import gzip,struct
now=int(time.time()*1000)-7200000*2; n=25*3600*3
h=json.dumps({"streams":[{"name":"ppg","count":n,"columns":[["t","i64"],["green","i32"]]},{"name":"heart_rate","count":1000,"columns":[["t","i64"],["bpm","i32"]]}]}).encode()
raw=b"WD01"+struct.pack("<I",len(h))+h+struct.pack(f"<{n}q",*[now+k*40 for k in range(n)])+struct.pack(f"<{n}i",*[k%50 for k in range(n)])+struct.pack("<1000q",*[now+k*1000 for k in range(1000)])+struct.pack("<1000i",*[60]*1000)
print(post(f"/v1/blocks/{d['id']}/abcdef0123456789/0",None,d["token"],gzip.compress(raw),"application/gzip"))
adb("shell","am","force-stop","ventures.mindware.watchdata.phone"); adb("shell","am","start","-n","ventures.mindware.watchdata.phone/.MainActivity")
find("Galaxy Watch Ultra",40); time.sleep(2); shot("home-data"); adb("shell","input","swipe","500","1600","500","500"); time.sleep(1); shot("home-data-2"); print("PHONE OK")
