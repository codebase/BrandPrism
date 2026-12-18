package commands

import (
	"errors"

	"github.com/urfave/cli/v2"
)

// ConnectCommand rejects legacy membership activation without consuming credentials.
var ConnectCommand = &cli.Command{
	Name:   "connect",
	Usage:  "Hub membership activation is unavailable",
	Hidden: true,
	Action: func(*cli.Context) error {
		return errors.New("membership activation through Hub is no longer supported")
	},
}
