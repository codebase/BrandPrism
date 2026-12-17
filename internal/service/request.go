package service

import (
	"context"
	"crypto/tls"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"time"
)

// discover checks candidate paths on a single approved set of destinations.
// Keep the original name for virtual hosting and certificate verification only.
func (h Heuristic) discover(u *url.URL, user string, cidrs []*net.IPNet) *url.URL {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	scheme, port := "https", uint16(443)
	switch u.Scheme {
	case "http":
		scheme, port = "http", 80
	case "https":
	default:
		return nil
	}
	if p := u.Port(); p != "" {
		n, err := strconv.ParseUint(p, 10, 16)
		if err != nil || n == 0 {
			return nil
		}
		port = uint16(n)
	}

	addrs, err := serviceAddresses(ctx, u.Hostname(), cidrs)
	if err != nil {
		return nil
	}

	client := NewHTTPClient(30*time.Second, cidrs)
	defer client.CloseIdleConnections()
	client.Transport.(*http.Transport).TLSClientConfig = &tls.Config{
		MinVersion: tls.VersionTLS12,
		ServerName: u.Hostname(),
	}
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

	candidates := h.candidates(u, user)
	for _, ip := range addrs {
		origin := scheme + "://" + netip.AddrPortFrom(ip.Unmap(), port).String()
		for _, candidate := range candidates {
			req, err := http.NewRequestWithContext(ctx, h.Method, origin, nil)
			if err != nil {
				return nil
			}
			req.Host = u.Host
			req.URL.Path, req.URL.RawPath, req.URL.RawQuery = candidate.Path, candidate.RawPath, candidate.RawQuery
			if u.User != nil {
				password, _ := u.User.Password()
				req.SetBasicAuth(u.User.Username(), password)
			}
			for key, val := range h.Headers {
				req.Header.Set(key, val)
			}
			resp, err := client.Do(req)
			if err != nil {
				break
			}
			_ = resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				return candidate
			}
		}
	}
	return nil
}
