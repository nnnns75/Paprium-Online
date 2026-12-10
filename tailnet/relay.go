package main

import (
	"fmt"
	"io"
	"net"
	"net/netip"
	"sync"
)

// Relay relie le jeu local à ses pairs Tailscale : un port local fixe par pair (firstPort + i).
type Relay struct {
	mu     sync.Mutex
	first  int // le port local du premier pair
	port   int // le port Tailscale des pairs
	game   *net.UDPAddr
	remote net.PacketConn
	links  []*link
}

type link struct {
	peer  netip.AddrPort
	local net.PacketConn
}

func NewRelay(game *net.UDPAddr, first, port int) *Relay {
	return &Relay{game: game, first: first, port: port}
}

// SetPeers remplace les pairs : les anciens ports locaux sont fermés, ceux des nouveaux ouverts.
func (r *Relay) SetPeers(ips []netip.Addr) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, l := range r.links {
		l.local.Close()
	}
	r.links = nil
	for i, ip := range ips {
		c, err := net.ListenPacket("udp", fmt.Sprintf("127.0.0.1:%d", r.first+i))
		if err != nil {
			for _, l := range r.links {
				l.local.Close()
			}
			r.links = nil
			return fmt.Errorf("port local %d occupé", r.first+i)
		}
		l := &link{peer: netip.AddrPortFrom(ip, uint16(r.port)), local: c}
		r.links = append(r.links, l)
		go r.out(l)
	}
	return nil
}

// out : ce que le jeu envoie au port local du pair part vers lui par Tailscale.
func (r *Relay) out(l *link) {
	buf := make([]byte, 2048)
	for {
		n, _, err := l.local.ReadFrom(buf)
		if err != nil {
			return
		}
		r.mu.Lock()
		remote := r.remote
		r.mu.Unlock()
		if remote != nil {
			remote.WriteTo(buf[:n], net.UDPAddrFromAddrPort(l.peer))
		}
	}
}

// Run : ce qui arrive par Tailscale d'un pair connu est remis au jeu depuis le port local de ce pair ; le reste est jeté.
func (r *Relay) Run(remote net.PacketConn) error {
	r.mu.Lock()
	r.remote = remote
	r.mu.Unlock()
	buf := make([]byte, 2048)
	for {
		n, from, err := remote.ReadFrom(buf)
		if err != nil {
			return err
		}
		ua, ok := from.(*net.UDPAddr)
		if !ok {
			continue
		}
		src := ua.AddrPort()
		r.mu.Lock()
		var dst net.PacketConn
		for _, l := range r.links {
			if l.peer.Addr() == src.Addr().Unmap() {
				dst = l.local
				break
			}
		}
		r.mu.Unlock()
		if dst != nil {
			dst.WriteTo(buf[:n], r.game)
		}
	}
}

// RelayTCP accepte les connexions de `l` et relie chacune à une connexion ouverte par `dial`.
func RelayTCP(l net.Listener, dial func() (net.Conn, error)) error {
	for {
		c, err := l.Accept()
		if err != nil {
			return err
		}
		go func() {
			defer c.Close()
			d, err := dial()
			if err != nil {
				return
			}
			defer d.Close()
			done := make(chan struct{}, 2)
			go func() { io.Copy(d, c); done <- struct{}{} }()
			go func() { io.Copy(c, d); done <- struct{}{} }()
			<-done
		}()
	}
}
