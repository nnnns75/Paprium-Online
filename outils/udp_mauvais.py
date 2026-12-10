#!/usr/bin/env python3
"""Relais UDP qui abîme le trafic (perte, latence, gigue) entre un invité et l'hôte, pour les essais.
   udp_mauvais.py PORT_ECOUTE HOTE_PORT PERTE(0-1) LATENCE_MS GIGUE_MS"""
import random, select, socket, sys, time, heapq
listen, host_port, loss, lat, jit = int(sys.argv[1]), int(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), float(sys.argv[5])
a = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); a.bind(('127.0.0.1', listen))     # côté invité
b = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); b.bind(('127.0.0.1', 0))          # côté hôte
guest = None; q = []; r = random.Random(7); n = 0
end = time.time() + float(sys.argv[6]) if len(sys.argv) > 6 else 1e18
while time.time() < end:
    now = time.time()
    while q and q[0][0] <= now:
        _, _, sock, data, to = heapq.heappop(q); sock.sendto(data, to)
    rd, _, _ = select.select([a, b], [], [], 0.001)
    for s in rd:
        data, frm = s.recvfrom(2000)
        if s is a: guest = frm; out, to = b, ('127.0.0.1', host_port)
        elif guest: out, to = a, guest
        else: continue
        if r.random() < loss: continue
        n += 1; heapq.heappush(q, (now + (lat + r.uniform(0, jit)) / 1000.0, n, out, data, to))
