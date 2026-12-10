#!/bin/bash
# Essai local du jeu en ligne : hôte + 2 invités sans fenêtre, même machine. Usage : net3.sh FRAMES [players] [delay]
N=${1:-1500}; P=${2:-3}; D=${3:-3}
B=${B:-$HOME/Downloads/paprium-online/build/linux/pc_port}
R=${R:-$HOME/.local/share/io.github.paprium-online/rom/paprium.bin}
E=$HOME/Downloads/paprium-online/essais/net
cd $E && rm -rf h g1 g2 && mkdir h g1 g2
python3 - <<'PY'
import random
for name, seed in (('h',1),('g1',2),('g2',3)):
    r=random.Random(seed); f=40; out=[]
    while f < 6000:
        l=r.randint(2,30); m=r.choice([0x8,0x2,0x1,0x100,0x10,0x20,0x40,0x80,0x12,0x22,0x88,0x42])
        out.append('%d %d %x'%(f,f+l,m)); f+=l+r.randint(1,40)
    open(name+'.pad','w').write('\n'.join(out)+'\n')
PY
HP1=7310; HP2=7310
if [ -n "$BAD" ]; then
  python3 $HOME/Downloads/paprium-online/outils/udp_mauvais.py 7321 7310 $BAD 300 & X1=$!; python3 $HOME/Downloads/paprium-online/outils/udp_mauvais.py 7322 7310 $BAD 300 & X2=$!
  HP1=7321; HP2=7322; sleep 0.5
fi
export PAPNET_MATCH=42 PAPNET_PLAYERS=$P PAPNET_DELAY=$D PAPNET_NAMES=hote,invite1,invite2
PAPNET_MODE=host PAPNET_PORT=7310 $B --rom $R --run-dir h --frames $N $PACED $EXTRA --pad h.pad > h.log 2>&1 & G="$!"
PAPNET_MODE=join PAPNET_SLOT=1 PAPNET_PORT=7311 PAPNET_HOST=127.0.0.1:$HP1 $B --rom $R --run-dir g1 --frames $N $PACED $EXTRA --pad g1.pad > g1.log 2>&1 & G="$G $!"
if [ $P = 3 ]; then
PAPNET_MODE=join PAPNET_SLOT=2 PAPNET_PORT=7312 PAPNET_HOST=127.0.0.1:$HP2 $B --rom $R --run-dir g2 --frames $N $PACED $EXTRA --pad g2.pad > g2.log 2>&1 & G="$G $!"
fi
T0=$(date +%s.%N); wait $G; echo "durée $(echo "$(date +%s.%N) - $T0" | bc 2>/dev/null || python3 -c "import time;print(time.time()-$T0)") s"; [ -n "$X1" ] && kill $X1 $X2
grep -a "pap-net\|RESULT" h.log g1.log g2.log | head -20
python3 - <<'PY'
def load(p):
    try: return [l.split()[2] for l in open(p) if l[0].isdigit()]
    except FileNotFoundError: return []
h=load('h/frames.txt'); a=load('g1/frames.txt'); b=load('g2/frames.txt')
print('trames', len(h), len(a), len(b))
for n,x in (('invité1',a),('invité2',b)):
    if x:
        d=[i for i,(p,q) in enumerate(zip(h,x)) if p!=q]
        print(n, 'différences', len(d), d[:3])
print('RAM différente de la 1re trame:', len(set(h)))
PY
