#!/bin/sh
# Copia de seguridad diaria de la base de datos (contiene datos de salud: permisos restringidos).
# Requiere el paquete sqlite3. Cron sugerido (usuario root):
#   0 2 * * * /opt/cuestionario-rn-guajira/deploy/respaldo.sh
set -e

ORIGEN=/var/lib/cuestionario-rn/cuestionario.db
DESTINO=/var/backups/cuestionario-rn
FECHA=$(date +%Y%m%d-%H%M)

mkdir -p "$DESTINO"
chmod 700 "$DESTINO"
sqlite3 "$ORIGEN" ".backup '$DESTINO/cuestionario-$FECHA.db'"
chmod 600 "$DESTINO/cuestionario-$FECHA.db"

# Conserva 30 días de respaldos.
find "$DESTINO" -name 'cuestionario-*.db' -mtime +30 -delete
