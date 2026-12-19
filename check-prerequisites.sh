#!/usr/bin/env bash
# Diagnostic sans enregistrement audio. Compatible avec la configuration du service.
set -u

failures=0
warnings=0
audio_name=${AUDIO_DEVICE_NAME:-"USB PnP Audio Device"}
keyboard_name=${KEYBOARD_NAME:-""}
python=${PYTHON:-python3}

ok() { printf '[OK] %s\n' "$*"; }
fail() { printf '[ÉCHEC] %s\n' "$*"; failures=$((failures + 1)); }
warn() { printf '[INFO] %s\n' "$*"; warnings=$((warnings + 1)); }

has_command() { command -v "$1" >/dev/null 2>&1; }

printf '%s\n' '=== Dépendances ==='
if has_command node; then
    node_version=$(node --version)
    ok "Node.js $node_version"
    if [[ $node_version =~ ^v([0-9]+) ]] && (( BASH_REMATCH[1] < 18 )); then
        warn 'Node.js 18 ou supérieur est recommandé.'
    fi
else
    fail 'Node.js absent.'
fi

python_available=0
if has_command "$python"; then
    python_available=1
    ok "$("$python" --version 2>&1)"
    if "$python" -c 'import evdev' >/dev/null 2>&1; then
        ok 'Module Python evdev disponible.'
        evdev_available=1
    else
        fail 'Module evdev absent pour ce Python (paquet python3-evdev sur Debian).'
        evdev_available=0
    fi
else
    fail "Python introuvable : $python"
    evdev_available=0
fi

for tool in arecord lsblk; do
    if has_command "$tool"; then
        ok "$tool disponible."
    else
        fail "$tool absent."
    fi
done

if [[ -n ${CAPTURE_VOLUME-70} ]]; then
    if has_command amixer; then
        ok 'amixer disponible.'
    else
        warn 'amixer absent : le volume de capture ne pourra pas être réglé automatiquement.'
    fi
fi

printf '\n%s\n' '=== Pavé numérique USB ==='
if (( python_available && evdev_available )); then
    if ! "$python" - "$keyboard_name" <<'PY'
import sys
from contextlib import closing

from evdev import InputDevice, ecodes, list_devices

name_filter = sys.argv[1].strip().lower()
keys = {ecodes.KEY_KP1, ecodes.KEY_END, ecodes.KEY_KP0, ecodes.KEY_INSERT}
found = False
unreadable = False
for path in list_devices():
    try:
        with closing(InputDevice(path)) as device:
            if device.info.bustype != ecodes.BUS_USB:
                continue
            if name_filter and name_filter not in device.name.lower():
                continue
            if keys.intersection(device.capabilities().get(ecodes.EV_KEY, [])):
                print(f"[OK] {device.name} ({path})")
                found = True
    except OSError:
        unreadable = True

if unreadable:
    print('[INFO] Certains périphériques d’entrée sont inaccessibles.')
sys.exit(0 if found else 1)
PY
    then
        fail 'Aucun pavé USB compatible accessible (vérifier le branchement et le compte utilisé).'
    fi
else
    warn 'Vérification du pavé impossible sans Python et evdev.'
fi

printf '\n%s\n' '=== Capture audio USB ==='
if has_command arecord; then
    audio_found=0
    if audio_list=$(LC_ALL=C arecord -l 2>&1); then
        while IFS= read -r line; do
            [[ $line == *"$audio_name"* ]] || continue
            if [[ $line =~ card[[:space:]]+([0-9]+): ]]; then
                card=${BASH_REMATCH[1]}
                device_path=$(readlink -f "/sys/class/sound/card${card}/device" 2>/dev/null || true)
                if [[ $device_path =~ /usb[0-9]+/ ]]; then
                    ok "$line"
                    audio_found=1
                fi
            fi
        done <<< "$audio_list"
    fi
    if (( ! audio_found )); then
        fail "Capture USB introuvable dans arecord -l : $audio_name"
    fi
else
    warn 'Vérification audio impossible sans arecord.'
fi

printf '\nBilan : %s échec(s), %s information(s).\n' "$failures" "$warnings"
(( failures == 0 ))
