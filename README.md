# Raspberry Pi — Enregistreur audio USB

Enregistreur audio autonome piloté par un pavé numérique USB. Le programme Node.js utilise `arecord` (ALSA) pour créer des fichiers WAV et un petit lecteur Python basé sur `evdev` pour lire les touches directement depuis Linux, sans écran ni terminal.

## Fonctionnement

| Touche du pavé numérique | Action |
|---|---|
| `1` | Démarrer un enregistrement |
| `0` | Arrêter l'enregistrement et finaliser le WAV |
| `+` maintenu, puis `8` | Redémarrer le Raspberry Pi |
| `+` maintenu, puis `9` | Éteindre le Raspberry Pi |

- `1` ne fait rien si un enregistrement est déjà en cours.
- `0` ne fait rien si aucun enregistrement n'est en cours.
- Avec NumLock désactivé, les touches physiques correspondantes `End` et `Insert` sont également reconnues.
- Les répétitions automatiques d'une touche maintenue sont ignorées.
- Pour les commandes d’alimentation, maintenir `+` et appuyer sur `8` ou `9` sur le même pavé. Relâcher `+` avant une nouvelle commande. Une touche maintenue ne répète pas la commande.
- Un enregistrement en cours est arrêté et le WAV est finalisé avant la demande d’alimentation. Attendre la fin de l’arrêt avant de débrancher le Pi.
- Le service demande le redémarrage ou l’arrêt à `systemctl` sans invite interactive. Le compte du service doit être autorisé par le système à effectuer cette opération. En cas de refus, consulter `journalctl -u audio-recorder.service`. Le programme reste actif après un refus, et le voyant signale une erreur générale.

## Destination des fichiers

Au démarrage de chaque enregistrement, le programme cherche un volume de stockage USB monté et accessible en écriture.

1. Si un volume USB est trouvé, le fichier WAV est créé à sa racine.
2. Sinon, le fichier est créé dans `~/recordings/`.

S'il y a plusieurs volumes USB montés, le premier volume accessible en écriture retourné par `lsblk` est utilisé.

**Important :** ne pas retirer la clé USB pendant un enregistrement. Le programme ne bascule pas automatiquement le fichier en cours vers le HOME. Arrêter d'abord l'enregistrement avec `0`.

Les fichiers sont nommés `record_YYYY-MM-DD_HH-mm-ss.wav`. Un suffixe est ajouté en cas de collision.

## Format audio

Paramètres par défaut :

- WAV / PCM signé 16 bits little-endian (`S16_LE`)
- Stéréo (2 canaux)
- 48 000 Hz
- Première entrée de capture listée par ALSA, via `plughw:CARD,DEVICE`.

Ces paramètres sont modifiables dans l'environnement du service (voir « Configuration »).

---

## Prérequis

- Raspberry Pi sous Raspberry Pi OS / Debian avec systemd.
- Node.js (version 18 ou supérieure recommandée).
- Python 3.
- Un périphérique de capture reconnu par ALSA, par exemple un microphone USB.
- Un pavé numérique USB.
- Une clé USB montée automatiquement par le système, si l'on souhaite enregistrer dessus.

### Voyant RGBLED01 sur Raspberry Pi 4

Pour utiliser le module Joy-IT RGBLED01 via SPI, activer SPI dans `sudo raspi-config`
via **Interface Options → SPI**, puis vérifier la configuration dans
`/boot/firmware/config.txt` (ou `/boot/config.txt` sur les anciennes versions).
Ajouter ou adapter les lignes suivantes dans la section `[all]`, sans créer de
définitions contradictoires.

```ini
[all]
core_freq=500
core_freq_min=500
```

Redémarrer avec `sudo reboot`. Sur le Pi 4 testé, fixer cette fréquence a supprimé
les couleurs intermittentes incorrectes du voyant. La fréquence minimale fixe
peut augmenter légèrement la consommation et la température au repos. Elle peut
également affecter les périphériques dont l'horloge dépend du cœur, notamment
SPI, I²C et le mini-UART. Vérifier les autres périphériques concernés après le
redémarrage. Ces valeurs ne fixent pas la fréquence des cœurs ARM.

Voir la [documentation Raspberry Pi sur les fréquences](https://www.raspberrypi.com/documentation/computers/config_txt.html)
et les [recommandations SPI de rpi_ws281x](https://github.com/jgarff/rpi_ws281x#spi).

Le service pilote le voyant automatiquement selon ces états.

| Voyant | État |
|---|---|
| Bleu clignotant | Initialisation ou démarrage de l’enregistrement |
| Vert fixe | Pavé détecté et entrée audio présente dans ALSA |
| Rouge clignotant | Enregistrement en cours |
| Orange fixe | Erreur générale ou pavé indisponible |
| Violet clignotant | Entrée audio indisponible ou erreur d’enregistrement audio |
| Éteint | Arrêt du service |

La présence de l’entrée audio est vérifiée toutes les cinq secondes. Le vert
indique sa détection, sans ouvrir de flux audio. Le rouge reste prioritaire
pendant un enregistrement. Les détails des erreurs figurent dans les journaux
du service. Si le voyant est absent, l’enregistreur continue de fonctionner.

Le service doit pouvoir ouvrir `/dev/spidev0.0`. Le fichier de service fourni
utilise le groupe `spi` de Raspberry Pi OS. Pour tester le module seul, lancer
`npm run test:led` depuis le dossier du projet. Pour calibrer, lancer
`npm run test:led -- --calibrate` lorsque le service est arrêté.

## 1. Installer les dépendances système

```bash
sudo apt update
sudo apt install -y nodejs npm python3 python3-evdev alsa-utils util-linux
```

Vérifier les versions :

```bash
node --version
python3 --version
arecord --version
```

### Diagnostic automatique

Depuis le dossier de l’application, avec les deux périphériques branchés :

```bash
./scripts/check-prerequisites.sh
```

Ou lancer `npm run check`. Le diagnostic vérifie les commandes requises, le module
`evdev`, un pavé USB compatible et une entrée de capture visible par ALSA.
Il utilise les variables `AUDIO_DEVICE_NAME`, `KEYBOARD_NAME` et `PYTHON` comme
l’application. Exécuter le diagnostic avec le compte qui lancera le service pour
vérifier que le pavé est accessible à ce compte. Aucun son n’est enregistré.
Le code de sortie vaut `0` si les vérifications réussissent et `1` en cas d’échec.

Le réglage du volume de capture utilise aussi `amixer`, fourni par le paquet
`alsa-utils`.

## 2. Vérifier la carte son

Brancher le périphérique audio puis lancer :

```bash
arecord -l
```

La sortie doit contenir au moins une entrée de capture, par exemple :

```text
card 1: Device [USB PnP Audio Device], device 0: USB Audio [USB Audio]
```

Le programme sélectionne la première entrée de `arecord -l` et refait la
détection avant chaque enregistrement. L’ordre peut changer après un redémarrage
ou un branchement. Si plusieurs entrées sont présentes, renseigner
`AUDIO_DEVICE_NAME` pour imposer un nom. Une entrée absente ou occupée peut
empêcher l’enregistrement. La détection ne vérifie pas le signal sonore.
`plughw` permet à ALSA d’adapter le format, la fréquence et les canaux si nécessaire.

## 3. Installer l'application

Depuis le dossier parent du dépôt `pi-audio-station`, copier le projet dans `/home/pi/` :

```bash
sudo cp -r pi-audio-station /home/pi/audio-recorder
sudo chown -R pi:pi /home/pi/audio-recorder
```

> Si ton utilisateur Linux ne s'appelle pas `pi`, remplace `pi` et `/home/pi` par ton nom d'utilisateur et son dossier personnel dans toutes les commandes et dans le fichier service.

Aucun paquet npm externe n'est nécessaire.

## 4. Autoriser l'accès à l'audio et au clavier

Le service doit pouvoir accéder à la carte son et aux périphériques `/dev/input/event*`.

```bash
sudo usermod -aG audio,input pi
```

La configuration systemd ci-dessous ajoute également ces groupes au service. Déconnecte/reconnecte l'utilisateur pour que ses groupes de session soient actualisés (utile pour les tests lancés manuellement).

Vérifier que le module Python est disponible :

```bash
python3 -c "import evdev; print('evdev OK')"
```

## 5. Repérer le pavé numérique

Brancher le pavé numérique puis :

```bash
ls -l /dev/input/by-id/
```

Pour afficher les noms connus par evdev :

```bash
python3 - <<'PY'
from evdev import InputDevice, list_devices
for p in list_devices():
    d = InputDevice(p)
    print(p, ":", d.name)
    d.close()
PY
```

Par défaut, le programme accepte tout périphérique qui expose les touches `KP1`, `KP0`, `END` ou `INSERT`. Si plusieurs claviers sont branchés, il est possible de filtrer par nom avec `KEYBOARD_NAME` dans le service systemd.

## 6. Tester avant l'installation automatique

Depuis le dossier de l'application :

```bash
cd /home/pi/audio-recorder
npm start
```

Appuyer sur `1` pour démarrer et `0` pour arrêter.

Le programme affiche ses messages dans le terminal. Arrêter le test avec `Ctrl+C`.

Si le programme indique qu'il ne trouve pas le pavé numérique, vérifier les droits du groupe `input` et le nom du périphérique.

## 7. Installer le démarrage automatique avec systemd

Copier le fichier de service :

```bash
sudo cp /home/pi/audio-recorder/systemd/audio-recorder.service /etc/systemd/system/
```

Si l'utilisateur n'est pas `pi`, modifier le service avant de continuer :

```bash
sudo nano /etc/systemd/system/audio-recorder.service
```

Adapter au minimum `User=`, `WorkingDirectory=` et `ExecStart=`. Ce dernier doit
pointer vers `src/recorder.js` et vers le chemin absolu de Node, notamment avec NVM.
Adapter aussi `RECORD_DIR` si nécessaire. Sur une installation existante, mettre
également à jour toute surcharge `ExecStart` créée avec `systemctl edit`.

Activer et démarrer :

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now audio-recorder.service
```

Vérifier l'état :

```bash
sudo systemctl status audio-recorder.service
```

Voir les journaux en direct :

```bash
sudo journalctl -u audio-recorder.service -f
```

Le service redémarre automatiquement si le programme Node.js se termine de manière inattendue.

## 8. Commandes utiles

Arrêter le service :

```bash
sudo systemctl stop audio-recorder.service
```

Le redémarrer :

```bash
sudo systemctl restart audio-recorder.service
```

Désactiver le lancement automatique :

```bash
sudo systemctl disable audio-recorder.service
```

Le réactiver :

```bash
sudo systemctl enable audio-recorder.service
```

## Configuration

Les paramètres sont définis dans `systemd/audio-recorder.service` :

| Variable | Valeur par défaut | Rôle |
|---|---|---|
| `AUDIO_DEVICE_NAME` | vide | Filtre facultatif sur le nom affiché par `arecord -l` |
| `KEYBOARD_NAME` | vide | Filtre facultatif sur le nom du pavé numérique |
| `RECORD_DIR` | `/home/pi/recordings` | Dossier de secours si aucune clé USB n'est disponible |
| `SAMPLE_RATE` | `48000` | Fréquence d'échantillonnage |
| `CHANNELS` | `2` | Nombre de canaux |
| `CAPTURE_VOLUME` | `70` | Volume de capture ALSA, de `0` à `100` en pourcentage |
| `PYTHON` | `python3` | Exécutable Python |
| `LED_ENABLED` | `1` | Mettre `0` pour désactiver le voyant |
| `LED_ORDER` | `RGB` | Ordre des canaux du module, à adapter après calibration si nécessaire |

Le volume est appliqué avant chaque enregistrement sur la carte détectée.
Une valeur vide désactive le réglage automatique. Si `amixer` est absent ou si
la carte ne propose pas de volume de capture, un message est journalisé et
l’enregistrement continue avec le niveau courant. Le pourcentage correspond à
l’échelle de volume brute d’ALSA.

Après modification du service :

```bash
sudo systemctl daemon-reload
sudo systemctl restart audio-recorder.service
```

## Dépannage

### Aucune entrée audio détectée

- Vérifier le branchement USB.
- Exécuter `arecord -l`.
- Si `AUDIO_DEVICE_NAME` est renseigné, vérifier qu’il correspond au nom affiché.
- Pour revenir à la sélection automatique, vider `AUDIO_DEVICE_NAME` dans le service et ses éventuelles surcharges systemd.

### Le pavé numérique ne répond pas

- Vérifier qu'il apparaît dans `ls -l /dev/input/by-id/` ou dans la liste evdev.
- Vérifier que le compte de service a accès au groupe `input`.
- Consulter les journaux : `sudo journalctl -u audio-recorder.service -n 100`.
- Vérifier que le pavé émet bien les touches `KP1` et `KP0` (ou `END` et `INSERT` lorsque NumLock est désactivé).

### La clé USB n'est pas utilisée

- Vérifier qu'elle est montée : `lsblk -o NAME,TRAN,TYPE,MOUNTPOINTS`.
- Vérifier que le volume est accessible en écriture par l'utilisateur `pi`.
- Le programme ne monte pas lui-même les clés USB : elles doivent être montées par le système.

### Aucun son ou erreur ALSA

Tester manuellement l'entrée audio :

```bash
arecord -D hw:1,0 -f S16_LE -c 2 -r 48000 -d 5 /tmp/test.wav
```

Remplacer `1,0` par les numéros de carte et de périphérique affichés par `arecord -l`.

## Arborescence

```text
audio-recorder/
├── src/
│   ├── recorder.js
│   ├── audio-devices.js
│   ├── led.js
│   ├── status-led.js
│   └── helpers/
│       ├── keyboard.py
│       ├── power_chords.py
│       └── led-spi-write.py
├── scripts/
│   ├── check-prerequisites.sh
│   └── led-test.js
├── tests/
│   ├── audio-devices.test.js
│   ├── status-led.test.js
│   └── test_power_chords.py
├── systemd/
│   └── audio-recorder.service
├── package.json
└── README.md
```

Lancer les tests locaux avec `npm test`.

## Remarques

- Le service n'a pas besoin d'écran, de session graphique ou de terminal.
- Le lecteur clavier recherche à nouveau les périphériques périodiquement, ce qui permet de récupérer un pavé numérique rebranché.
- Le fichier WAV est finalisé à l'arrêt normal via `SIGINT` envoyé à `arecord`.
- Une coupure d'alimentation ou le retrait de la clé pendant l'écriture peut endommager le fichier en cours.
