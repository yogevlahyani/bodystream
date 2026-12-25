import sys; sys.path.insert(0,".github/try")
import common; from common import *
import threading, math, random
common.prefix="l-"; P="io.github.yogevlahyani.bodystream.phone"
def typ(label,t): tap(label); sh("input","text",t); time.sleep(1.5)
def hide(): sh("input","keyevent","111"); time.sleep(1)
sh("settings","put","global","hide_error_dialogs","1"); time.sleep(20)
s=call("/api/auth/sign-up/email",{"email":"live@example.com","password":"correcthorsebattery","name":"x"},head={"x-signup-code":"ci"})[1]
dev=call("/v1/devices",{"name":"Galaxy Watch"},s)[0]
def report():
    while True:
        try: call(f"/v1/watch/{dev['id']}?wait=60",{"recording":True,"problem":None,"values":{"heart_rate":[64,1],"ppg":[2000000,0]},"labels":[]},dev["token"])
        except Exception as e: print("report",e)
        time.sleep(3)
def beat(t):
    p=(t/940)%1
    return int(2_000_000+6000*math.exp(-((p-.2)/.07)**2)+2200*math.exp(-((p-.48)/.09)**2)+900*math.sin(t/2600))
def move(t):
    a=0 if (t//3000)%2 else 700*math.sin(t/110)*math.exp(-((t%3000)-1200)**2/5e5)
    return [int(a+random.randint(-12,12)),int(a/2),4096+int(a)]
def send():
    last=int(time.time()*1000)//40*40; ahead=None
    while True:
        time.sleep(random.choice([.25,.25,.45,.6])); now=int(time.time()*1000)
        ts=range(last+40,now+1,40); last=ts[-1] if ts else last
        b={"sentAt":now,"clock":0,"streams":{"ppg":[[t,beat(t),0] for t in ts],"accelerometer":[[t,*move(t)] for t in ts],"heart_rate":[[now,64,1]],"skin_temperature":[[now,33.4,28.1,0]],"gyroscope":[[t,.1,.2,.05] for t in ts]}}
        try: call(f"/v1/watch/{dev['id']}/samples",b,dev["token"])
        except Exception as e: print("send",e)
def live():
    threading.Thread(target=report,daemon=True).start()
    threading.Thread(target=send,daemon=True).start()
def names(): return [(n["text"] or n["content-desc"]) for n in nodes() if n["text"] or n["content-desc"]]

import http.server
seen=[]
class Fake(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        seen.append((self.path,self.headers.get("Authorization")))
        ok=self.headers.get("Authorization")=="Bearer "+"k"*64
        b=json.dumps(({"muscleGroupSets":{"Chest":6,"Shoulders":4,"Quadriceps":8,"Lower Back":6,"Abdominals":3}} if "dashboard" in self.path else {"weight":81.5012,"height":None,"body_fat_percentage":21.02}) if ok else {}).encode()
        self.send_response(200 if ok else 401); self.send_header("Content-Type","application/json"); self.send_header("Content-Length",str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self,*a): pass
threading.Thread(target=http.server.ThreadingHTTPServer(("0.0.0.0",4000),Fake).serve_forever,daemon=True).start()
import urllib.request as U
U.urlopen(U.Request("http://localhost:3000/v1/body",data=json.dumps({"gender":"other","height":171,"weight":60,"bodyFat":None,"age":41,"wrist":"left"}).encode(),method="PUT",headers={"Content-Type":"application/json","Authorization":"Bearer "+s}))
adb("reverse","tcp:3000","tcp:3000"); sh("am","start","-n",P+"/.MainActivity"); find("Sign in",120)
typ("Server address","http://localhost:3000"); typ("Email","live@example.com"); hide(); typ("Password.*","correcthorsebattery"); hide(); shot("before"); tap("Sign in")
time.sleep(6)
def press(label,x,y):
    at=look(label); print("press",label,at); x,y=at or (x,y); sh("input","tap",str(x),str(y)); time.sleep(1.2)
def there(label):
    for _ in range(12):
        for n in nodes() or []:
            if re.fullmatch(label,n["text"]) or re.fullmatch(label,n["content-desc"]): return True
        sh("input","swipe","540","1500","540","1100","600"); time.sleep(1)
there("Connect SparkyFitness"); shot("card"); tap("Connect SparkyFitness"); time.sleep(1)
sh("input","swipe","540","1500","540","1100"); time.sleep(1)
typ("Its address","http://10.0.2.2:4000"); hide(); typ("API key","short"); hide(); shot("form")
there("Connect"); tap("Connect"); time.sleep(3); shot("wrong-key")
for _ in range(4): sh("input","swipe","540","1500","540","1450")
tap("API key"); [sh("input","keyevent","67") for _ in range(6)]; sh("input","text","k"*64); hide()
there("Connect"); tap("Connect"); time.sleep(3); shot("connected")
print([(n["text"] or n["content-desc"]) for n in nodes()])
for _ in range(6): sh("input","swipe","540","700","540","1900")
there("Open"); tap("Open"); time.sleep(20); shot("body")
print(names()); sh("input","tap","651","367"); time.sleep(4); shot("skin"); sh("input","swipe","300","1100","800","1100","700"); time.sleep(3); shot("turned")
print("SEEN",seen); print("BODY",call("/v1/body",t=s)[0])
print(sh("logcat","-d","-b","crash","-t","30").stdout[-1500:])
