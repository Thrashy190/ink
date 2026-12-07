// Package auth holds the pieces of signing in that do not touch HTTP or the database: password hashing, random
// tokens, a limit on failed attempts, and the OpenID Connect client.
package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

// Argon2id with OWASP's recommended minimum: 19 MiB, 2 passes, 1 lane. The parameters are stored with each hash,
// so raising them later only changes new passwords.
const (
	argonMemory  = 19 * 1024
	argonTime    = 2
	argonThreads = 1
	argonKeyLen  = 32
	argonSaltLen = 16
)

// hashing caps how many hashes run at once: each takes argonMemory, and a burst of sign-in attempts must not take
// all the memory there is.
var hashing = make(chan struct{}, 4)

const (
	MinPasswordLength = 12
	maxPasswordLength = 256
)

// CheckPasswordRules says what is wrong with a new password, in words for the person choosing it.
func CheckPasswordRules(password, username string) error {
	n := utf8.RuneCountInString(password)
	switch {
	case n < MinPasswordLength:
		return fmt.Errorf("use at least %d characters", MinPasswordLength)
	case n > maxPasswordLength:
		return fmt.Errorf("use at most %d characters", maxPasswordLength)
	case username != "" && strings.EqualFold(password, username):
		return errors.New("the password can't be the username")
	}
	return nil
}

// HashPassword returns the password's Argon2id hash in the PHC string format.
func HashPassword(password string) (string, error) {
	salt := make([]byte, argonSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	hashing <- struct{}{}
	key := argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	<-hashing
	b64 := base64.RawStdEncoding
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s", argon2.Version, argonMemory, argonTime, argonThreads, b64.EncodeToString(salt), b64.EncodeToString(key)), nil
}

// CheckPassword says whether password matches hash. A malformed hash never matches.
func CheckPassword(hash, password string) bool {
	parts := strings.Split(hash, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return false
	}
	var memory, time uint32
	var threads uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &time, &threads); err != nil || memory == 0 || time == 0 || threads == 0 {
		return false
	}
	// A hash with parameters far above Ink's own did not come from Ink; computing it could take minutes or gigabytes
	if memory > 1024*1024 || time > 16 {
		return false
	}
	b64 := base64.RawStdEncoding
	salt, err := b64.DecodeString(parts[4])
	if err != nil {
		return false
	}
	want, err := b64.DecodeString(parts[5])
	if err != nil || len(want) == 0 {
		return false
	}
	hashing <- struct{}{}
	got := argon2.IDKey([]byte(password), salt, time, memory, threads, uint32(len(want)))
	<-hashing
	return subtle.ConstantTimeCompare(got, want) == 1
}

// dummyHash is checked against when a username does not exist, so that answering takes as long as for one that
// does, and the time does not tell which usernames are taken.
var dummyHash, _ = HashPassword("ink-dummy-password-for-unknown-users")

// CheckNoPassword spends the time CheckPassword would, and always fails.
func CheckNoPassword(password string) bool {
	CheckPassword(dummyHash, password)
	return false
}
