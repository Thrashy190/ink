package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"strings"
)

// NewToken returns a random token to give out (in a cookie or a link) and the hash to keep. Only the hash is
// stored, so a copy of the database cannot be used to sign in.
func NewToken() (token string, hash []byte) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic("auth: no randomness: " + err.Error()) // crypto/rand does not fail on supported systems
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, HashToken(token)
}

// HashToken is the hash NewToken stores for token.
func HashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// RandomString returns n bytes of randomness, URL-safe. For OIDC state, nonces and PKCE verifiers.
func RandomString(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("auth: no randomness: " + err.Error())
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// setupAlphabet leaves out letters and digits that are easy to mistake for each other (0/O, 1/I/L).
const setupAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

// NewSetupCode returns a code like "K7QP-M2XD-9RTA" for the first setup screen. Ink prints it in its log, so only
// someone who can read the server's log can set Ink up. 12 characters from 31 are about 59 bits.
func NewSetupCode() string {
	// Bytes from 248 up are dropped: 248 is 8 × 31, so every character stays equally likely
	limit := byte(256 / len(setupAlphabet) * len(setupAlphabet))
	var s strings.Builder
	b := make([]byte, 1)
	for n := 0; n < 12; {
		if _, err := rand.Read(b); err != nil {
			panic("auth: no randomness: " + err.Error())
		}
		if b[0] >= limit {
			continue
		}
		if n > 0 && n%4 == 0 {
			s.WriteByte('-')
		}
		s.WriteByte(setupAlphabet[int(b[0])%len(setupAlphabet)])
		n++
	}
	return s.String()
}

// NormalizeSetupCode accepts a code typed in lower case, with spaces or without dashes.
func NormalizeSetupCode(code string) string {
	var s strings.Builder
	for _, r := range strings.ToUpper(code) {
		if strings.ContainsRune(setupAlphabet, r) {
			s.WriteRune(r)
		}
	}
	out := s.String()
	if len(out) != 12 {
		return out
	}
	return out[0:4] + "-" + out[4:8] + "-" + out[8:12]
}
