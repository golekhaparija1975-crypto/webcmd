# webcmd-plugin-swiggy

Search Swiggy for a dish and review its final cart price across restaurants.

## Install

```bash
webcmd plugin install github:agentrhq/webcmd/swiggy
```

## Command

```bash
webcmd swiggy order "chicken biryani" --limit 3
```

The command uses the saved Swiggy browser location and login session. It never places an order. Coupon offers are eligible only when their visible text does not mention a bank, UPI, credit card, or debit card.

## Login and browser profiles

Connect the Edge profile through the Cloak/Webcmd browser extension, then check that Webcmd can see it:

```bash
webcmd doctor
webcmd profile list -f json
webcmd profile use <alias-or-context-id>
webcmd swiggy login --site-session persistent
```

Complete the Swiggy login and delivery-location selection in Edge. Never send an OTP or other credential through chat. Verify the session before running the workflow:

```bash
webcmd swiggy whoami --site-session persistent -f json
webcmd swiggy order "chicken biryani" --limit 3 --site-session persistent -f json
```

Webcmd does not provide VNC/noVNC. The profile must appear as `connected: true` in `profile list`; an Xvfb display cannot be used for manual login.