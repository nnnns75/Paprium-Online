// pap-ping : mesure la latence Tailscale vers un joueur (direct ou par relais DERP). Outil de diagnostic.
// Usage : pap-ping --state DIR IP [N]
package main

import (
	"context"
	"flag"
	"fmt"
	"net/netip"
	"os"
	"sort"
	"strconv"
	"time"

	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
)

var authKey string

func main() {
	dir := flag.String("state", "", "dossier d'état")
	flag.Parse()
	if *dir == "" || flag.NArg() < 1 || authKey == "" {
		fmt.Fprintln(os.Stderr, "usage : pap-ping --state DIR IP [N]")
		os.Exit(2)
	}
	ip := netip.MustParseAddr(flag.Arg(0))
	n := 30
	if flag.NArg() > 1 {
		n, _ = strconv.Atoi(flag.Arg(1))
	}
	srv := &tsnet.Server{Hostname: "pap-ping", Dir: *dir, ClientSecret: authKey + "?ephemeral=true&preauthorized=true",
		Ephemeral: true, AdvertiseTags: []string{"tag:x2player"}, Logf: func(string, ...any) {}}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	if _, err := srv.Up(ctx); err != nil {
		fmt.Println("Tailscale :", err)
		os.Exit(1)
	}
	cancel()
	lc, _ := srv.LocalClient()
	var ms []float64
	for i := 0; i < n; i++ {
		c, cl := context.WithTimeout(context.Background(), 5*time.Second)
		r, err := lc.Ping(c, ip, tailcfg.PingDisco)
		cl()
		if err != nil || r.Err != "" {
			fmt.Println(i, "échec", err, r)
			continue
		}
		via := "DIRECT " + r.Endpoint
		if r.DERPRegionID != 0 {
			via = "RELAIS DERP " + r.DERPRegionCode
		}
		ms = append(ms, r.LatencySeconds*1000)
		fmt.Printf("%2d %6.1f ms  %s\n", i, r.LatencySeconds*1000, via)
		time.Sleep(300 * time.Millisecond)
	}
	if len(ms) > 0 {
		sort.Float64s(ms)
		fmt.Printf("min %.1f  médiane %.1f  max %.1f ms (%d réponses)\n", ms[0], ms[len(ms)/2], ms[len(ms)-1], len(ms))
	}
	srv.Close()
}
