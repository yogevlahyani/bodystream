set -x
S=io.github.yogevlahyani.bodystream.demo; mkdir -p /tmp/shots
shot() { adb exec-out screencap -p > /tmp/shots/$1.png; }
tap() { adb shell uiautomator dump /sdcard/u.xml >/dev/null; B=$(adb shell cat /sdcard/u.xml | tr '>' '\n' | grep "text=\"$1\"" | grep -oE 'bounds="[^"]+"' | grep -oE '[0-9]+' | paste -sd' '); set -- $B; adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)); }
services() { echo "SERVICES $1: $(adb shell dumpsys activity services $S | grep -E "isForeground|ServiceRecord" | tr -s ' ' | paste -sd' ')"; }
adb shell svc power stayon true
adb install -r -g /tmp/new.apk; adb shell am start -W -n $S/bodystream.app.MainActivity; sleep 8; services before
adb install -r -g /tmp/new.apk; sleep 15; services "after an update, never recorded"
adb shell am start -W -n $S/bodystream.app.MainActivity; sleep 6; tap Record; sleep 10; adb shell uiautomator dump /dev/tty | grep -o "text=\"[^\"]*\"" | head; services recording; shot 1-recording
adb install -r /tmp/new.apk; sleep 20; services "after an update while recording"
adb shell am start -W -n $S/bodystream.app.MainActivity; sleep 6; shot 2-after-update
adb logcat -d | grep -E " Bodystream|FATAL|ForegroundService" | grep -v "	at " | tail -20
