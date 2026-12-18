package commands

import (
	"errors"

	"github.com/urfave/cli/v2"
)

// PlacesCommands rejects legacy geocoding jobs before opening the database.
var PlacesCommands = &cli.Command{
	Name:   "places",
	Usage:  "Remote geocoding is unavailable",
	Hidden: true,
	Subcommands: []*cli.Command{
		{
			Name:   "update",
			Usage:  "Remote geocoding is unavailable",
			Hidden: true,
			Flags: []cli.Flag{
				&cli.BoolFlag{Name: "force", Aliases: []string{"f"}, Hidden: true},
				&cli.BoolFlag{Name: "yes", Aliases: []string{"y"}, Hidden: true},
			},
			Action: func(*cli.Context) error {
				return errors.New("remote geocoding is no longer supported. Existing GPS data remains available")
			},
		},
	},
}
