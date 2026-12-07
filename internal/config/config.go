// Package config reads Ink's settings from the environment. docs/configuration.md describes each one.
package config

import "os"

type Config struct {
	// Addr is where the HTTP server listens, e.g. "127.0.0.1:8080" or ":8080" for every interface.
	Addr string
	// DatabaseURL is a Postgres connection string.
	DatabaseURL string
	// Seed adds the welcome notes the first time Ink starts on an empty database.
	Seed bool
}

func Load() Config {
	return Config{
		Addr:        env("INK_ADDR", "127.0.0.1:8080"),
		DatabaseURL: env("DATABASE_URL", "postgres://ink:ink@localhost:5433/ink?sslmode=disable"),
		Seed:        env("INK_SEED", "true") != "false",
	}
}

func env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}
