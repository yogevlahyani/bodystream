import sys; sys.path.insert(0,".github/try")
import common; from common import *
import gzip, struct, threading, math, random
common.prefix="l-"; P="io.github.yogevlahyani.bodystream.phone"
def typ(label,t): tap(label); sh("input","text",t); time.sleep(1.5)
def hide(): sh("input","keyevent","111"); time.sleep(1)
def emu(x,y,z): adb("emu","sensor","set","acceleration",f"{x:.2f}:{y:.2f}:{z:.2f}")
def names(): return [(n["text"] or n["content-desc"]) for n in nodes() if n["text"] or n["content-desc"]]
sh("settings","put","global","hide_error_dialogs","1"); time.sleep(15)
sh("settings","put","system","time_12_24","24")
J=call("/api/auth/sign-up/email",{"email":"motion@example.com","password":"correcthorsebattery","name":"x"},head={"Origin":"http://localhost:3000","x-signup-code":"ci"})
T=J[1]
call("/v1/devices",{"name":"Galaxy Watch"},T)
def login():
    adb("reverse","tcp:3000","tcp:3000"); sh("am","start","-n",P+"/.MainActivity"); find("Sign in",120)
    typ("Server address","http://localhost:3000"); typ("Email","motion@example.com"); hide(); typ("Password.*","correcthorsebattery"); hide(); tap("Sign in"); time.sleep(8)
def scroll(): sh("input","swipe","540","1700","540","700","600"); time.sleep(1.5)
def state(tag):
    print("==",tag, time.strftime("%H:%M:%S"))
    print(sh("dumpsys","activity","services",P).stdout.count("isForeground=true"),"foreground services")
    print([l.strip() for l in sh("dumpsys","power").stdout.splitlines() if "bodystream" in l][:4])
    print([l.strip() for l in sh("dumpsys","sensorservice").stdout.splitlines() if "bodystream" in l][-8:])
def blocks():
    out={}
    for b in call("/v1/blocks",t=T,method="GET")[0]["blocks"]:
        r=urllib.request.Request(f"http://localhost:3000/v1/blocks/{b['id']}",headers={"Authorization":"Bearer "+T})
        raw=gzip.decompress(urllib.request.urlopen(r).read()); n=struct.unpack("<I",raw[4:8])[0]; h=json.loads(raw[8:8+n]); at=8+n
        print("block",b["boot"][:4],b["seq"],b["bytes"],"bytes",[(s["name"],s["count"]) for s in h["streams"]])
        for s in h["streams"]:
            t=list(struct.unpack(f"<{s['count']}q",raw[at:at+8*s["count"]])); at+=8*s["count"]; c=[]
            for name,_ in s["columns"][1:]: c.append(struct.unpack(f"<{s['count']}f",raw[at:at+4*s["count"]])); at+=4*s["count"]
            out.setdefault(s["name"],[]).extend(zip(t,*c))
    for k,v in out.items():
        v.sort(); d=[b[0]-a[0] for a,b in zip(v,v[1:])]
        sec={}
        for x in v: sec[x[0]//1000]=sec.get(x[0]//1000,0)+1
        print(k,len(v),"from",time.strftime("%H:%M:%S",time.localtime(v[0][0]/1000)),"to",time.strftime("%H:%M:%S",time.localtime(v[-1][0]/1000)),"worst gap ms",sorted(d)[-4:],"last",[round(q,3) for q in v[-1][1:]])
        print("  a second:"," ".join(str(sec.get(s,0)) for s in range(v[0][0]//1000,v[-1][0]//1000+1)))
print([l.strip() for l in sh("dumpsys","sensorservice").stdout.splitlines() if "wakeUp" in l or "ccelerometer" in l or "ignificant" in l or "otation" in l][:40])
login(); tap("Settings"); time.sleep(3); shot("settings-top")
for _ in range(6):
    if look("Motion"): break
    scroll()
scroll(); shot("off"); tap("Motion"); time.sleep(3); shot("asks")
a=look("Allow"); print("asked for notifications",bool(a))
if a: sh("input","tap",str(a[0]),str(a[1]))
time.sleep(6); shot("on"); print(names()); state("on")
sh("input","keyevent","26"); time.sleep(2)  # screen off
def walk(secs):
    end=time.time()+secs; i=0
    while time.time()<end: i+=1; emu(2*math.sin(i),9.8+random.random(),1)
walk(40); state("walked, screen off")
emu(0,9.81,0); time.sleep(70); state("still")
sh("dumpsys","battery","unplug"); print(sh("dumpsys","deviceidle","force-idle").stdout); time.sleep(60); state("deep sleep forced")
walk(20); print(sh("dumpsys","deviceidle","get","deep").stdout); sh("dumpsys","deviceidle","unforce"); sh("dumpsys","battery","reset")
sh("input","keyevent","KEYCODE_WAKEUP"); sh("wm","dismiss-keyguard"); time.sleep(2)
sh("cmd","statusbar","expand-notifications"); time.sleep(3); shot("notification"); sh("cmd","statusbar","collapse"); time.sleep(1)
# away from the recents
sh("input","keyevent","KEYCODE_APP_SWITCH"); time.sleep(2); sh("input","swipe","540","1300","540","100","200"); time.sleep(3); state("app swiped away")
sh("am","start","-n",P+"/.MainActivity"); time.sleep(8); tap("Settings"); time.sleep(3)
for _ in range(6):
    if look("Motion"): break
    scroll()
scroll(); shot("later"); print(names())
time.sleep(20)
print("--- before stopping"); blocks()
tap("Motion"); time.sleep(12); shot("stopped"); print(names()); state("off")
print("--- after stopping"); blocks()
print("devices",call("/v1/devices",t=T,method="GET")[0])
tap("Motion"); time.sleep(5); state("on again")
adb("reboot"); time.sleep(20); adb("wait-for-device")
for _ in range(90):
    if sh("getprop","sys.boot_completed").stdout.strip()=="1": break
    time.sleep(2)
time.sleep(40); state("after a restart of the phone"); adb("reverse","tcp:3000","tcp:3000")
sh("input","keyevent","82"); time.sleep(2)
sh("am","start","-n",P+"/.MainActivity"); time.sleep(25)
tap("Settings"); time.sleep(3)
for _ in range(6):
    if look("Delete motion"): break
    scroll()
shot("after-restart"); tap("Delete motion"); time.sleep(1); shot("delete"); tap("Delete|DELETE"); time.sleep(5)
print("--- after deleting"); blocks()
for _ in range(6):
    if look("Sign out"): break
    scroll()
tap("Sign out"); time.sleep(15); shot("signed-out"); state("signed out")
print("devices",call("/v1/devices",t=T,method="GET")[0])
print(sh("run-as",P,"ls","files").stdout)
print(sh("logcat","-d","-b","crash","-t","60").stdout[-3000:])
print(sh("logcat","-d","-s","PhoneMotion:*","WM-WorkerWrapper:*","-t","60").stdout[-5000:])
