# Run fleet on a Mac mini, and use it on your laptop and phone

`fleet` runs in Docker on a Mac that stays on. Your other devices open the same page through
[Tailscale](https://tailscale.com), a private network between your own devices. Nothing is open to the internet.

It's for one person. Whoever can open the page can read every conversation and use every agent, with your login at the
model's provider. Someone else needs a `fleet` of their own.

## Before you start

- On the mini: Docker with Compose, and Tailscale. In System Settings > Energy, turn on "Prevent automatic sleeping when
  the display is off".
- On your laptop and phone: Tailscale, logged in with the same account.
- On any computer: [Claude Code](https://code.claude.com), for step 2.

## Set it up

On the mini:

1. Make a folder for it, get [`compose.yaml`](../compose.yaml), and put your agents' folders in `agents`:

   ```bash
   mkdir -p ~/fleet/agents && cd ~/fleet
   curl -fsSLO https://raw.githubusercontent.com/NexusHomeLab/fleet/main/compose.yaml
   ```

   In `agent.yaml`, `localhost` now means the container. Use an app's `https` address instead.

2. Get a token for your Claude subscription. It lasts a year. Run this on a computer where you can open a browser:

   ```bash
   claude setup-token
   ```

3. Share the page with your own devices. `Tailscale serve status` lists what you already share. If port 8443 is in that
   list, choose another one here and in step 4, or this takes its place:

   ```bash
   /Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg --https=8443 4100
   ```

   It prints the address. The first time, it may ask you to turn on HTTPS.

4. Create the settings file, which only you can read, and open it:

   ```bash
   touch .env && chmod 600 .env && open -e .env
   ```

   Fill in the address from step 3, your login at Tailscale, the token from step 2, and each key that your agents need,
   under the name that `agent.yaml` uses:

   ```
   FLEET_URL=https://my-mini.example.ts.net:8443
   FLEET_USER=me@example.com
   CLAUDE_CODE_OAUTH_TOKEN=
   MY_APP_KEY=
   ```

5. Start it. This waits until it's healthy:

   ```bash
   docker compose up -d --build --wait
   ```

6. Check each agent:

   ```bash
   docker compose exec fleet node src/cli.ts check /agents/<name>
   ```

## Open it on your devices

Turn on Tailscale on the device and open the address from step 3, including `https://` and the port.

| Device           | To open it like an app                                           |
| ---------------- | ---------------------------------------------------------------- |
| iPhone, iPad     | Safari: Share > Add to Home Screen                               |
| Android          | Chrome: menu > Add to Home screen                                |
| Mac              | Safari: File > Add to Dock                                       |
| Any other laptop | Chrome or Edge: the install button at the end of the address bar |

An answer goes on when you close the page or lock the phone. You see the rest when you come back. There are no
notifications yet.

## Look after it

In `~/fleet` on the mini:

| To                      | Do this                                                                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Change an agent         | Edit its folder. It applies from the next message                                                                                                                          |
| Change a key or setting | Edit `.env`, then `docker compose up -d --wait`                                                                                                                            |
| See what went wrong     | `docker compose logs --tail 50`                                                                                                                                            |
| Upgrade fleet           | Read the [release notes](https://github.com/NexusHomeLab/fleet/releases), then `docker compose build --pull && docker compose up -d --wait --force-recreate`               |
| Upgrade Claude Code     | Change its version in `compose.yaml`, then `docker compose up -d --build --wait --force-recreate`. Then [check the limits](../README.md#what-protects-you-and-what-doesnt) |
| Stop it                 | `docker compose down`. With `-v`, this also deletes all conversations                                                                                                      |
| Stop sharing it         | `/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --https=8443 off`                                                                                              |

Without `--force-recreate`, Compose sometimes leaves the old version running after an upgrade.

To choose when to upgrade, put a version instead of `latest` in `compose.yaml`, such as `fleet:0.1.0`. That's also how you
go back to an older one.

Restarting stops an answer that is being written. You can continue the conversation after. Conversations are in the
Docker volume `fleet_data` and aren't backed up.

## If it doesn't work

| You see                         | Reason                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| This login is not allowed       | `FLEET_USER` isn't the login of this device in Tailscale, or the device has a tag    |
| This address is not allowed     | `FLEET_URL` isn't exactly the address you opened                                     |
| The page doesn't load           | Tailscale is off on the device, or the mini is asleep or Docker isn't running        |
| `set MY_APP_KEY`                | The key is missing in `.env`                                                         |
| Not logged in, or a token error | `CLAUDE_CODE_OAUTH_TOKEN` is missing, incomplete or older than a year. Repeat step 2 |

## What protects it

- The container has only your agents' folders, which it can't change, and its own conversations.
- Only the mini itself can reach the port. Other devices come through Tailscale, which tells `fleet` whose device it is,
  and `fleet` accepts only `FLEET_USER`.
- **Don't use `tailscale funnel` or forward the port on your router.** They are for making things public.
- **`.env` holds your keys and your Claude login.** Whoever reads it can use them.
- Anyone holding your unlocked phone or laptop can use your agents, and so can other programs on the mini.
