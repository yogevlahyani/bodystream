import sys; sys.path.insert(0,".github/try")
import common; from common import *
import threading, math, random
common.prefix="l-"; W=json.load(open("apps/api/public/body/sample.json")); P="io.github.yogevlahyani.bodystream.phone"
def typ(label,t): tap(label); sh("input","text",t); time.sleep(1.5)
def hide(): sh("input","keyevent","111"); time.sleep(1)
sh("settings","put","global","hide_error_dialogs","1"); time.sleep(20)
S=json.load(open("/tmp/seed.json")); dev=S["dev"]; s=S["token"]
import http.server
class Fake(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        b=json.dumps({"muscleGroupSets":{"Chest":6,"Shoulders":4,"Quadriceps":8,"Lower Back":6,"Abdominals":3}} if "dashboard" in self.path else {"weight":76,"height":None,"body_fat_percentage":18}).encode()
        self.send_response(200); self.send_header("Content-Type","application/json"); self.send_header("Content-Length",str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self,*a): pass
threading.Thread(target=http.server.ThreadingHTTPServer(("0.0.0.0",4000),Fake).serve_forever,daemon=True).start()
def report():
    while True:
        try: call(f"/v1/watch/{dev['id']}?wait=60",{"recording":True,"problem":None,"values":{"heart_rate":[64,1],"ppg":[2000000,0]},"labels":[]},dev["token"])
        except Exception as e: print("report",e)
        time.sleep(3)
ph={"t":None,"p":0.0}
def br(t): return math.sin(2*math.pi*18*t/60000)
def beat(t):
    d=0 if ph["t"] is None else max(0,t-ph["t"])/1000
    ph["t"]=t; ph["p"]+=62*(1+.05*br(t))/60*d
    w=max(0,math.sin(2*math.pi*ph["p"]))**2
    return int(2_000_000+4000*(1-.15*br(t))*w+500*br(t)+random.uniform(-60,60))
def move(t):
    b=br(t)
    return [int((600+1.5*b+random.uniform(-1,1))*4.096),int((100+.5*b+random.uniform(-1,1))*4.096),int((790-b+random.uniform(-1,1))*4.096)]
def send():
    last=int(time.time()*1000)//40*40; ahead=None
    while True:
        time.sleep(random.choice([.25,.25,.45,.6])); now=int(time.time()*1000)
        ts=range(last+40,now+1,40); last=ts[-1] if ts else last
        b={"sentAt":now,"clock":0,"streams":{"ppg":[[t,beat(t),0] for t in ts],"accelerometer":[[t,*W[t//40%200][:3]] for t in ts],"heart_rate":[[now,64,1]],"skin_temperature":[[now,33.4,28.1,0]],"gyroscope":[[t,*[v/1000 for v in W[t//40%200][3:]]] for t in ts]}}
        try: call(f"/v1/watch/{dev['id']}/samples",b,dev["token"])
        except Exception as e: print("send",e)
def live():
    threading.Thread(target=report,daemon=True).start()
    threading.Thread(target=send,daemon=True).start()
def names(): return [(n["text"] or n["content-desc"]) for n in nodes() if n["text"] or n["content-desc"]]


def at(x,y,wait=1.5): sh("input","tap",str(x),str(y)); time.sleep(wait)
def tab(n): at([180,540,900][n],2262,4)
def swipe(*a,wait=1.5): sh("input","swipe",*map(str,a)); time.sleep(wait)
sh("settings","put","system","time_12_24","24")
adb("reverse","tcp:3000","tcp:3000"); sh("am","start","-n",P+"/.MainActivity"); find("Sign in",120)
typ("Server address","http://localhost:3000"); typ("Email","live@example.com"); hide(); typ("Password.*","correcthorsebattery"); hide(); tap("Sign in")
time.sleep(25); shot("now")
live(); time.sleep(30); shot("walk"); time.sleep(1); shot("walk2")
swipe(540,800,800,800,400); shot("dragged")
swipe(60,1300,60,700,500); shot("scrolled"); swipe(60,900,60,1700,500); shot("back")
at(935,1593,14); shot("full"); time.sleep(3); shot("full-later")
sh("input","keyevent","4"); time.sleep(4); shot("closed")
print(sh("top","-b","-n","1","-m","8").stdout)
print(sh("logcat","-d","-b","crash","-t","30").stdout[-1500:])
print(sh("logcat","-d","-s","ReactNativeJS:*","chromium:*","-t","40").stdout[-3000:])
