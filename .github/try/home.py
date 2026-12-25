import sys; sys.path.insert(0,".github/try")
import common; from common import *
import threading, math, random
common.prefix="l-"; P="io.github.yogevlahyani.bodystream.phone"
def typ(label,t): tap(label); sh("input","text",t); time.sleep(1.5)
def hide(): sh("input","keyevent","111"); time.sleep(1)
sh("settings","put","global","hide_error_dialogs","1"); time.sleep(20)
S=json.load(open("/tmp/seed.json")); dev=S["dev"]; s=S["token"]
import http.server
EMPTY=True
class Fake(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        b=json.dumps({"muscleGroupSets":{} if EMPTY else {"Chest":6,"Shoulders":4,"Quadriceps":8,"Lower Back":6,"Abdominals":3}} if "dashboard" in self.path else {"weight":76,"height":None,"body_fat_percentage":18}).encode()
        self.send_response(200); self.send_header("Content-Type","application/json"); self.send_header("Content-Length",str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self,*a): pass
threading.Thread(target=http.server.ThreadingHTTPServer(("0.0.0.0",4000),Fake).serve_forever,daemon=True).start()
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


def at(x,y,wait=1.5): sh("input","tap",str(x),str(y)); time.sleep(wait)
def tab(n): at([180,540,900][n],2262,4)
def swipe(*a,wait=1.5): sh("input","swipe",*map(str,a)); time.sleep(wait)
sh("settings","put","system","time_12_24","24")
adb("reverse","tcp:3000","tcp:3000"); sh("am","start","-n",P+"/.MainActivity"); find("Sign in",120)
typ("Server address","http://localhost:3000"); typ("Email","live@example.com"); hide(); typ("Password.*","correcthorsebattery"); hide(); tap("Sign in")
time.sleep(25); shot("now")
tab(2); shot("settings"); tap("Connect SparkyFitness"); time.sleep(1); swipe(540,1500,540,1000,400)
typ("Its address","http://10.0.2.2:4000"); hide(); typ("API key","k"*64); hide(); tap("Connect"); time.sleep(4); shot("connected"); sh("input","keyevent","4"); time.sleep(3); shot("no-sets"); EMPTY=False; tab(2); tab(0); time.sleep(4); shot("sets")
live(); time.sleep(12); shot("live"); swipe(540,1900,540,900,400); shot("live-cards"); swipe(540,1900,540,900,400); shot("live-end")
for _ in range(4): swipe(540,700,540,1900,300,wait=.6)
time.sleep(4); shot("live-top")
swipe(700,900,800,900,300); at(890,1590,3); shot("skin"); at(960,1450,16); shot("full"); sh("input","keyevent","4"); time.sleep(3); shot("closed")
print(sh("logcat","-d","-b","crash","-t","30").stdout[-1500:])
print(sh("logcat","-d","-s","ReactNativeJS:*","chromium:*","-t","40").stdout[-3000:])
