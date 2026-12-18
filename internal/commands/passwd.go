package commands

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/urfave/cli/v2"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/rnd"
	"github.com/photoprism/photoprism/pkg/txt"
)

// PasswdCommand configures the command name, flags, and action.
var PasswdCommand = &cli.Command{
	Name:        "passwd",
	Usage:       "Changes the local account password of a registered user",
	Description: UserPasswordDescription + fmt.Sprintf(" PHOTOPRISM_PASSWORD_LENGTH sets the minimum (default %d characters). The maximum is %d bytes.", entity.PasswordLengthDefault, txt.ClipPassword),
	ArgsUsage:   "[username]",
	Flags: []cli.Flag{
		&cli.BoolFlag{
			Name:    "show",
			Aliases: []string{"s"},
			Hidden:  true,
		},
		&cli.StringFlag{
			Name:  "hash-file",
			Usage: "write the bcrypt hash to a new private `FILE`",
		},
		&cli.BoolFlag{
			Name:    "remove",
			Aliases: []string{"rm"},
			Usage:   "removes password to disable local authentication",
		},
	},
	Action: passwdAction,
}

// passwdAction changes the password of the user specified as command argument.
func passwdAction(ctx *cli.Context) error {
	if TrailingFlagToken(ctx) != "" {
		return cli.Exit("put password flags before the username", 2)
	}
	id := clean.Username(ctx.Args().First())

	// Name or UID provided?
	if id == "" {
		return ShowUsageError(ctx)
	}

	conf, err := InitConfig(ctx)

	_, cancel := context.WithCancel(context.Background())
	defer cancel()

	if err != nil {
		return err
	}

	conf.InitDb()
	defer conf.Shutdown()

	// Find user record.
	var m *entity.User

	if rnd.IsUID(id, entity.UserUID) {
		m = entity.FindUserByUID(id)
	} else {
		m = entity.FindUserByExactName(id)
	}

	if m == nil {
		return fmt.Errorf("user %s not found", clean.LogQuote(id))
	} else if m.IsDeleted() {
		return fmt.Errorf("user %s has been deleted", clean.LogQuote(id))
	}

	if ctx.Bool("show") {
		return cli.Exit("use --hash-file FILE to export the bcrypt hash privately", 2)
	}
	if ctx.IsSet("hash-file") && ctx.Bool("remove") {
		return cli.Exit("cannot combine --hash-file with --remove", 2)
	}

	// Remove account password if the --remove or --rm flag is set.
	if ctx.Bool("remove") {
		if err = m.DeletePassword(); err != nil {
			return err
		}

		// Revoke login sessions and connected apps, but not app passwords or client access tokens.
		m.RevokeDerivedSessions(nil)
		log.Info("local account password removed")

		return nil
	}

	newPassword, err := promptNewPassword(ctx.App.Writer, entity.PasswordLength)
	if err != nil {
		return err
	}

	var output *privateOutput
	if ctx.IsSet("hash-file") {
		if output, err = reservePrivateOutput(ctx.String("hash-file")); err != nil {
			return err
		}
		defer output.close()
	}

	if err = m.SetPassword(newPassword); err != nil {
		return err
	}

	// Revoke login sessions and connected apps, but not app passwords or client access tokens.
	m.RevokeDerivedSessions(nil)

	log.Info("local account password changed")
	if output != nil {
		pw := entity.FindPassword(m.UserUID)
		if pw == nil || pw.Hash == "" {
			return errors.New("password changed but its hash could not be exported")
		}
		return output.save([]byte(pw.Hash + "\n"))
	}

	return nil
}

// promptNewPassword validates the policy before requesting confirmation.
func promptNewPassword(out io.Writer, minimum int) (string, error) {
	if _, err := io.WriteString(out, "New password: "); err != nil {
		return "", err
	}
	password := getPassword()
	if len([]rune(password)) < minimum {
		return "", fmt.Errorf("password must have at least %d characters", minimum)
	} else if len(password) > txt.ClipPassword {
		return "", fmt.Errorf("password must have at most %d bytes", txt.ClipPassword)
	}

	if _, err := io.WriteString(out, "Retype Password: "); err != nil {
		return "", err
	}
	if password != getPassword() {
		return "", errors.New("passwords did not match, please try again")
	}
	return password, nil
}

// License: MIT Open Source
// Copyright (c) Joe Linoff 2016
// Go code to prompt for password using only standard packages by utilizing syscall.ForkExec() and syscall.Wait4().
// Correctly resets terminal echo after ^C interrupts.
//
// techEcho() - turns terminal echo on or off.
func termEcho(on bool) {
	// Common settings and variables for both stty calls.
	attrs := syscall.ProcAttr{
		Dir:   "",
		Env:   []string{},
		Files: []uintptr{os.Stdin.Fd(), os.Stdout.Fd(), os.Stderr.Fd()},
		Sys:   nil}
	var ws syscall.WaitStatus
	cmd := "echo"
	if !on {
		cmd = "-echo"
	}

	// Enable/disable echoing.
	pid, err := syscall.ForkExec( //nolint:gosec // uses fixed binary and arguments
		"/bin/stty",
		[]string{"stty", cmd},
		&attrs)
	if err != nil {
		panic(err)
	}

	// Wait for the stty process to complete.
	_, err = syscall.Wait4(pid, &ws, 0, nil)
	if err != nil {
		panic(err)
	}
}

// getPassword reads terminal input and may be replaced by tests.
var getPassword = readPassword

// readPassword reads a password from the terminal without echoing it.
func readPassword() string {
	// Catch a ^C interrupt.
	// Make sure that we reset term echo before exiting.
	signalChannel := make(chan os.Signal, 1)
	signal.Notify(signalChannel, os.Interrupt)
	go func() {
		for range signalChannel {
			fmt.Println("")
			termEcho(true)
			os.Exit(1)
		}
	}()

	// Echo is disabled, now grab the data.
	termEcho(false) // disable terminal echo
	reader := bufio.NewReader(os.Stdin)
	text, err := reader.ReadString('\n')
	termEcho(true) // always re-enable terminal echo
	fmt.Println("")
	if err != nil {
		// The terminal has been reset, go ahead and exit.
		fmt.Println("ERROR:", err.Error())
		os.Exit(1)
	}
	return strings.TrimSpace(text)
}
