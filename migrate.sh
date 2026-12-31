#!/bin/sh
# Brings the database up to date with prisma/schema.prisma. Railway runs it before each
# deployment (railway.toml). It stops, and the old version stays online, if data would be lost.
cd /tools && exec node node_modules/prisma/build/index.js db push
