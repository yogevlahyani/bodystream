import base64,glob,os,subprocess
subprocess.run("sudo apt-get install -y -q imagemagick >/dev/null",shell=True)
for f in sorted(glob.glob("/tmp/shots/*.png")):
    n=os.path.basename(f)
    if n[0]=="p": subprocess.run(["convert",f,"-resize","45%","-colors","128","png8:/tmp/o.png"])
    else: subprocess.run(["convert",f,"-colors","128","png8:/tmp/o.png"])
    b=base64.b64encode(open("/tmp/o.png","rb").read()).decode()
    for k in range(0,len(b),3000): print("SHOT",n,b[k:k+3000])
