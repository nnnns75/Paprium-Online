package main

import (
	"net"
	"net/netip"
	"testing"
	"time"
)

// Un hôte et deux invités, chacun avec son « Tailscale » (une adresse de boucle locale) et son jeu.
func TestStar(t *testing.T) {
	ips := []string{"127.0.0.2", "127.0.0.3", "127.0.0.4"}
	games := make([]net.PacketConn, 3)
	relays := make([]*Relay, 3)
	for i := range ips {
		g, err := net.ListenPacket("udp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		games[i] = g
		relays[i] = NewRelay(g.LocalAddr().(*net.UDPAddr), 17211+10*i, 17200)
		remote, err := net.ListenPacket("udp", ips[i]+":17200")
		if err != nil {
			t.Fatal(err)
		}
		go relays[i].Run(remote)
	}
	a := func(s string) netip.Addr { return netip.MustParseAddr(s) }
	if err := relays[0].SetPeers([]netip.Addr{a(ips[1]), a(ips[2])}); err != nil {
		t.Fatal(err)
	}
	relays[1].SetPeers([]netip.Addr{a(ips[0])})
	relays[2].SetPeers([]netip.Addr{a(ips[0])})
	time.Sleep(50 * time.Millisecond)
	read := func(c net.PacketConn) (string, net.Addr) {
		c.SetReadDeadline(time.Now().Add(2 * time.Second))
		b := make([]byte, 100)
		n, from, err := c.ReadFrom(b)
		if err != nil {
			t.Fatal(err)
		}
		return string(b[:n]), from
	}
	// invité 1 → hôte (par son port local 17221 = premier pair de l'invité 1)
	games[1].WriteTo([]byte("de 1"), &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 17221})
	got, from1 := read(games[0])
	if got != "de 1" || from1.(*net.UDPAddr).Port != 17211 {
		t.Fatalf("hôte reçoit %q de %v", got, from1)
	}
	games[2].WriteTo([]byte("de 2"), &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 17231})
	got, from2 := read(games[0])
	if got != "de 2" || from2.(*net.UDPAddr).Port != 17212 {
		t.Fatalf("hôte reçoit %q de %v", got, from2)
	}
	// l'hôte répond à chacun à l'adresse d'où il l'a vu venir
	games[0].WriteTo([]byte("à 1"), from1)
	games[0].WriteTo([]byte("à 2"), from2)
	if got, _ := read(games[1]); got != "à 1" {
		t.Fatalf("invité 1 reçoit %q", got)
	}
	if got, _ := read(games[2]); got != "à 2" {
		t.Fatalf("invité 2 reçoit %q", got)
	}
}
