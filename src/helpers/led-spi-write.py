#!/usr/bin/env python3
"""Send one pre-encoded WS2812 frame via Linux spidev."""
import fcntl
import os
import struct
import sys

SPI_IOC_WR_MODE = 0x40016B01
SPI_IOC_WR_BITS_PER_WORD = 0x40016B03
SPI_IOC_WR_MAX_SPEED_HZ = 0x40046B04


def main():
    frame = bytes.fromhex(sys.argv[1])
    with open('/dev/spidev0.0', 'wb', buffering=0) as device:
        fcntl.ioctl(device, SPI_IOC_WR_MODE, struct.pack('B', 0))
        fcntl.ioctl(device, SPI_IOC_WR_BITS_PER_WORD, struct.pack('B', 8))
        fcntl.ioctl(device, SPI_IOC_WR_MAX_SPEED_HZ, struct.pack('I', 2400000))
        if os.write(device.fileno(), frame) != len(frame):
            raise OSError('Écriture SPI incomplète')


if __name__ == '__main__':
    main()
