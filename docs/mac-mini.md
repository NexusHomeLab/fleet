# Run fleet on a Mac mini, and use it on your laptop and phone

`fleet` runs on a Mac that stays on. Your other devices open the same page through [Tailscale](https://tailscale.com), a
private network between your own devices. Nothing is open to the internet.

It's for one person. Whoever can open the page can read every conversation and use every agent, with your login at the
model's provider. Someone else needs a `fleet` of their own, under their own account on the Mac.

## Before you start

On the mini, sitting at it or with Screen Sharing. Over SSH, macOS keeps your keychain locked.

- Install Node 26, [Claude Code](https://code.claude.com) and Tailscale. Run `claude` once and log in.
- In System Settings > Energy, turn on "Prevent automatic sleeping when the display is off".
- On your laptop and phone, install Tailscale and log in with the same account.

## Set it up

1. Get `fleet`:

   ```bash
   git clone https://github.com/NexusHomeLab/fleet.git ~/fleet
   cd ~/fleet && npm ci
   ```

2. Copy your agents' folders to `~/agents`, and check each one:

   ```bash
   node src/cli.ts check ~/agents/<name>
   ```

   In `agent.yaml`, `localhost` now means the mini.

3. Put each key that your agents need in the keychain, under the name that `agent.yaml` uses. This asks for the key, so it
   doesn't end up in your shell's history:

   ```bash
   security add-generic-password -U -a "$USER" -s MY_APP_KEY -w
   ```

4. Share the page with your own devices. `Tailscale serve status` lists what you already share. If port 8443 is in that
   list, choose another one here and in every later step, or this takes its place:

   ```bash
   /Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg --https=8443 4100
   ```

   It prints the address, such as `https://my-mini.example.ts.net:8443`. The first time, it may ask you to turn on HTTPS.

5. Create the script that starts `fleet`. Before you run this, fill in the address from step 4 and the login that you use
   for Tailscale:

   ```bash
   mkdir -p ~/.config/fleet
   cat > ~/.config/fleet/start <<END
   #!/bin/zsh
   export PATH="$(dirname "$(which node)"):$(dirname "$(which claude)"):/usr/bin:/bin"
   export FLEET_URL="https://my-mini.example.ts.net:8443"
   export FLEET_USER="me@example.com"
   cd ~/fleet && exec node src/cli.ts serve ~/agents
   END
   chmod 700 ~/.config/fleet/start
   ```

   Then open the file and add a line for each key from step 3, above the line that starts with `cd`:

   ```bash
   export MY_APP_KEY="$(security find-generic-password -s MY_APP_KEY -w)"
   ```

6. Let macOS start it when you log in, and again if it stops:

   ```bash
   cat > ~/Library/LaunchAgents/fleet.plist <<END
   <?xml version="1.0" encoding="UTF-8"?>
   <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
   <plist version="1.0">
   <dict>
     <key>Label</key><string>fleet</string>
     <key>ProgramArguments</key><array><string>$HOME/.config/fleet/start</string></array>
     <key>RunAtLoad</key><true/>
     <key>KeepAlive</key><true/>
     <key>StandardOutPath</key><string>$HOME/Library/Logs/fleet.log</string>
     <key>StandardErrorPath</key><string>$HOME/Library/Logs/fleet.log</string>
   </dict>
   </plist>
   END
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/fleet.plist
   cat ~/Library/Logs/fleet.log
   ```

   The last line shows both addresses. If something is wrong, it says what.

## Open it on your devices

Turn on Tailscale on the device and open the address from step 4, including `https://` and the port.

| Device           | To open it like an app                                           |
| ---------------- | ---------------------------------------------------------------- |
| iPhone, iPad     | Safari: Share > Add to Home Screen                               |
| Android          | Chrome: menu > Add to Home screen                                |
| Mac              | Safari: File > Add to Dock                                       |
| Any other laptop | Chrome or Edge: the install button at the end of the address bar |

An answer goes on when you close the page or lock the phone. You see the rest when you come back. There are no
notifications yet.

## Look after it

| To                           | Do this on the mini                                                               |
| ---------------------------- | --------------------------------------------------------------------------------- |
| Change an agent              | Edit its folder. It applies from the next message                                 |
| Add or change a key          | Step 3, its line in `~/.config/fleet/start`, then restart                         |
| Restart                      | `launchctl kickstart -k gui/$(id -u)/fleet`                                       |
| Update                       | `cd ~/fleet && git pull && npm ci`, then restart                                  |
| See what went wrong          | `tail ~/Library/Logs/fleet.log`                                                   |
| See when Claude's login ends | `claude auth status --text`                                                       |
| Stop it                      | `launchctl bootout gui/$(id -u)/fleet`. To keep it off, also delete `fleet.plist` |
| Stop sharing it              | `/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --https=8443 off`     |

Restarting stops an answer that is being written. You can continue the conversation after.

Conversations are in `~/.local/share/fleet` and aren't backed up.

## If it doesn't work

| You see                        | Reason                                                                                         |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| This login is not allowed      | `FLEET_USER` isn't the login of this device in Tailscale, or the device has a tag              |
| This address is not allowed    | `FLEET_URL` isn't exactly the address you opened                                               |
| The page doesn't load          | Tailscale is off on the device, the mini is asleep, or nobody has logged in since it restarted |
| `set MY_APP_KEY`               | The key's line is missing in `~/.config/fleet/start`, or the key isn't in the keychain         |
| An agent can't reach the model | Claude Code's login has ended. Run `claude` on the mini and log in                             |

## What protects it

- `fleet` listens only on the mini itself. Other devices always come through Tailscale, which tells `fleet` whose device
  it is, and `fleet` accepts only `FLEET_USER`.
- **Don't use `tailscale funnel` or forward the port on your router.** They are for making things public.
- Anyone holding your unlocked phone or laptop can use your agents.
- There is no container: `fleet` runs as you, and other programs on the mini can reach it without a login. See
  [what protects you, and what doesn't](../README.md#what-protects-you-and-what-doesnt).
