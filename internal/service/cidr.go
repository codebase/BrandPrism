package service

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"github.com/photoprism/photoprism/pkg/http/client"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/http/safe"
)

var errServiceHostNotAllowed = errors.New("service host is not allowed by services-cidr")

// Service clients only dial approved IP literals. Tests use local fixtures.
var (
	lookupIP    = net.DefaultResolver.LookupNetIP
	dialContext = (&net.Dialer{Timeout: 10 * time.Second}).DialContext
)

// ParseCIDRs parses comma-separated CIDR ranges and IPs.
func ParseCIDRs(raw string) (result []*net.IPNet, err error) {
	raw = strings.TrimSpace(raw)

	if raw == "" {
		return result, nil
	}

	for token := range strings.SplitSeq(raw, ",") {
		token = strings.TrimSpace(token)

		if token == "" {
			continue
		}

		if ip := net.ParseIP(token); ip != nil {
			result = append(result, singleIPNet(ip))
			continue
		}

		if _, network, parseErr := net.ParseCIDR(token); parseErr != nil {
			return nil, fmt.Errorf("invalid services-cidr value %q", token)
		} else {
			result = append(result, network)
		}
	}

	if len(result) == 0 {
		return nil, errors.New("empty services-cidr list")
	}
	return result, nil
}

// singleIPNet returns the narrowest CIDR network for a single IP.
func singleIPNet(ip net.IP) *net.IPNet {
	if ip == nil {
		return nil
	}

	if ip = ip.To4(); ip != nil {
		return &net.IPNet{IP: ip, Mask: net.CIDRMask(32, 32)}
	}

	if ip = ip.To16(); ip != nil {
		return &net.IPNet{IP: ip, Mask: net.CIDRMask(128, 128)}
	}

	return nil
}

// IPAllowed reports whether an IP is allowed by the configured CIDR rules; cloud metadata addresses never are.
func IPAllowed(ip net.IP, cidrs []*net.IPNet) bool {
	if len(cidrs) == 0 {
		return safe.IsPublicIP(ip)
	}

	addr, ok := netip.AddrFromSlice(ip)
	if !ok || safe.IsMetadataAddr(addr) || ip.IsUnspecified() || ip.IsMulticast() || ip.IsLinkLocalUnicast() {
		return false
	}

	for _, network := range cidrs {
		if network != nil && network.Contains(ip) {
			return true
		}
	}

	return false
}

// ValidateURLHost checks every address before accepting a remote service.
func ValidateURLHost(u *url.URL, cidrs []*net.IPNet, timeout time.Duration) error {
	if u == nil || (u.Scheme != "http" && u.Scheme != "https") {
		return errServiceHostNotAllowed
	}

	ctx := context.Background()

	if timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(context.Background(), timeout)
		defer cancel()
	}

	_, err := serviceAddresses(ctx, u.Hostname(), cidrs)
	return err
}

// Reject mixed answers as a unit. Never pass the hostname to the dialer after checking DNS.
func serviceAddresses(ctx context.Context, host string, cidrs []*net.IPNet) ([]netip.Addr, error) {
	if host == "" || strings.Contains(host, "%") {
		return nil, errServiceHostNotAllowed
	}

	var addrs []netip.Addr
	if ip, err := netip.ParseAddr(host); err == nil {
		addrs = []netip.Addr{ip}
	} else {
		dnsCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		addrs, err = lookupIP(dnsCtx, "ip", host)
		if err != nil || len(addrs) == 0 {
			return nil, errServiceHostNotAllowed
		}
	}
	for _, addr := range addrs {
		if addr.Zone() != "" || !IPAllowed(addr.AsSlice(), cidrs) {
			return nil, errServiceHostNotAllowed
		}
	}
	return addrs, nil
}

func dialService(ctx context.Context, network, addr string, cidrs []*net.IPNet) (net.Conn, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, errServiceHostNotAllowed
	}
	addrs, err := serviceAddresses(ctx, host, cidrs)
	if err != nil {
		return nil, err
	}
	for _, ip := range addrs {
		var conn net.Conn
		conn, err = dialContext(ctx, network, net.JoinHostPort(ip.Unmap().String(), port))
		if err != nil {
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			continue
		}
		peer := peerIP(conn.RemoteAddr())
		if !peer.Equal(ip.AsSlice()) || !IPAllowed(peer, cidrs) {
			_ = conn.Close()
			return nil, errServiceHostNotAllowed
		}
		return conn, nil
	}
	return nil, err
}

// peerIP returns the IP address of a connection peer without its zone, or nil if there is none.
func peerIP(addr net.Addr) net.IP {
	if tcp, ok := addr.(*net.TCPAddr); ok {
		if tcp == nil {
			return nil
		}

		return tcp.IP
	} else if addr == nil {
		return nil
	} else if ip, err := header.ParseAddr(addr.String()); err == nil {
		return ip.AsSlice()
	}

	return nil
}

// NewHTTPClient connects directly so a proxy cannot resolve the service host independently.
func NewHTTPClient(timeout time.Duration, cidrs []*net.IPNet) *http.Client {
	return &http.Client{
		Timeout: timeout,
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
				return dialService(ctx, network, addr, cidrs)
			},
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if err := client.LimitRedirects(via); err != nil {
				return err
			}

			if len(via) == 0 || req.URL.Scheme != via[0].URL.Scheme || !strings.EqualFold(req.URL.Host, via[0].URL.Host) {
				return errServiceHostNotAllowed
			}
			return ValidateURLHost(req.URL, cidrs, 5*time.Second)
		},
	}
}
