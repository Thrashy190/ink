package auth

import (
	"sync"
	"time"
)

// Limiter slows down guessing: after Free failures in a row for a key (a username, an address), the key is locked
// for Base, then twice as long after each further failure, up to Max. A success clears the key.
type Limiter struct {
	Free int
	Base time.Duration
	Max  time.Duration

	mu    sync.Mutex
	keys  map[string]*attempts
	now   func() time.Time
	swept time.Time
}

type attempts struct {
	failures int
	until    time.Time
	last     time.Time
}

func NewLimiter(free int, base, max time.Duration) *Limiter {
	return &Limiter{Free: free, Base: base, Max: max, keys: map[string]*attempts{}, now: time.Now}
}

// Wait says how long key is still locked for; zero means it may try now.
func (l *Limiter) Wait(key string) time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	a := l.keys[key]
	if a == nil {
		return 0
	}
	if d := a.until.Sub(l.now()); d > 0 {
		return d
	}
	return 0
}

// Fail counts a failure for key.
func (l *Limiter) Fail(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.sweep(now)
	a := l.keys[key]
	if a == nil {
		a = &attempts{}
		l.keys[key] = a
	}
	a.failures++
	a.last = now
	if over := a.failures - l.Free; over > 0 {
		d := l.Base
		for i := 1; i < over && d < l.Max; i++ {
			d *= 2
		}
		a.until = now.Add(min(d, l.Max))
	}
}

// Succeed clears key.
func (l *Limiter) Succeed(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.keys, key)
}

// sweep forgets keys with nothing recent, once an hour, so the map does not grow forever.
func (l *Limiter) sweep(now time.Time) {
	if now.Sub(l.swept) < time.Hour {
		return
	}
	l.swept = now
	for k, a := range l.keys {
		if now.After(a.until) && now.Sub(a.last) > 24*time.Hour {
			delete(l.keys, k)
		}
	}
}
