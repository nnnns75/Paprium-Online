// pap-tailnet : nœud Tailscale intégré à Paprium Online (lancé par l'appli, arrêté avec elle).
//
//	lobby   : TCP 127.0.0.1:8775 → <--lobby> à travers Tailscale (le lobby du NAS, le même que Type X Recomp)
//	parties : chaque pair i a son port local 127.0.0.1:(7211+i) ; ce que le jeu y envoie part vers <pair i>:7200 ;
//	          ce que le pair i envoie à notre :7200 Tailscale est remis au jeu (127.0.0.1:<--game>) depuis ce port.
//	          Le jeu voit donc chaque joueur à une adresse fixe : l'invité joint l'hôte à 127.0.0.1:7211.
//	contrôle: http://127.0.0.1:8774/status (GET), /peers (POST {"ips":["100.x.y.z", …]} ; [] = aucun)
//
// Port 7200 côté Tailscale : celui que les règles d'accès ouvrent déjà entre joueurs (tag:x2player).
// S'arrête quand son entrée standard se ferme (l'appli est partie).
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"sync"
	"time"

	"tailscale.com/tsnet"
)

// authKey : secret de client OAuth, injecté à la compilation (-ldflags "-X main.authKey=…").
var authKey string

const (
	tailPort  = 7200
	firstPort = 7211
	maxPeers  = 2
)

type state struct {
	mu    sync.Mutex
	State string   `json:"state"`
	IP    string   `json:"ip"`
	Error string   `json:"error"`
	Peers []string `json:"peers"`
}

func (s *state) set(st, ip, e string) { s.mu.Lock(); s.State, s.IP, s.Error = st, ip, e; s.mu.Unlock() }

func main() {
	dir := flag.String("state", "", "dossier d'état (requis)")
	host := flag.String("hostname", "pap-joueur", "nom de cet appareil dans Tailscale")
	lobby := flag.String("lobby", "x2-lobby:8765", "adresse du lobby dans Tailscale")
	game := flag.Int("game", 7210, "port UDP local du jeu")
	ctlPort := flag.Int("control", 8774, "port TCP local de contrôle")
	lobbyPort := flag.Int("lobby-port", 8775, "port TCP local du lobby")
	first := flag.Int("first", firstPort, "port UDP local du premier pair")
	flag.Parse()
	if *dir == "" || authKey == "" {
		fmt.Fprintln(os.Stderr, "pap-tailnet : --state manquant ou programme compilé sans clé")
		os.Exit(2)
	}
	st := &state{State: "starting", Peers: []string{}}
	ctl, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *ctlPort))
	if err != nil {
		log.Fatalf("pap-tailnet : port de contrôle %d occupé (%v)", *ctlPort, err)
	}
	go func() { io.Copy(io.Discard, os.Stdin); os.Exit(0) }()

	srv := &tsnet.Server{
		Hostname:      *host,
		Dir:           *dir,
		ClientSecret:  authKey + "?ephemeral=true&preauthorized=true",
		Ephemeral:     true,
		AdvertiseTags: []string{"tag:x2player"},
		Logf:          func(string, ...any) {},
	}
	relay := NewRelay(&net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: *game}, *first, tailPort)
	go control(ctl, st, relay)
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		_, err = srv.Up(ctx)
		cancel()
		if err == nil {
			break
		}
		st.set("error", "", "Tailscale : "+err.Error())
		log.Printf("pap-tailnet : %v (nouvel essai dans 15 s)", err)
		time.Sleep(15 * time.Second)
	}
	ip4, _ := srv.TailscaleIPs()
	log.Printf("pap-tailnet : connecté, %s", ip4)

	lob, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *lobbyPort))
	if err != nil {
		st.set("error", ip4.String(), fmt.Sprintf("port %d occupé", *lobbyPort))
		select {}
	}
	go RelayTCP(lob, func() (net.Conn, error) {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Dial(ctx, "tcp", *lobby)
	})
	remote, err := srv.ListenPacket("udp", netip.AddrPortFrom(ip4, tailPort).String())
	if err != nil {
		st.set("error", ip4.String(), "UDP Tailscale : "+err.Error())
		select {}
	}
	st.set("running", ip4.String(), "")
	relay.Run(remote)
}

func control(l net.Listener, st *state, relay *Relay) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, r *http.Request) {
		st.mu.Lock()
		defer st.mu.Unlock()
		w.Header().Set("content-type", "application/json")
		json.NewEncoder(w).Encode(st)
	})
	mux.HandleFunc("POST /peers", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			IPs []string `json:"ips"`
		}
		if json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&b) != nil || len(b.IPs) > maxPeers {
			http.Error(w, "json", http.StatusBadRequest)
			return
		}
		var addrs []netip.Addr
		for _, s := range b.IPs {
			a, err := netip.ParseAddr(s)
			if err != nil {
				http.Error(w, "ip", http.StatusBadRequest)
				return
			}
			addrs = append(addrs, a)
		}
		if err := relay.SetPeers(addrs); err != nil {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		st.mu.Lock()
		st.Peers = append([]string{}, b.IPs...)
		st.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	})
	http.Serve(l, mux)
}
