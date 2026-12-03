# Alfil · tu entrenador de ajedrez (prototipo)

App web para jugar, entender tus errores y no repetirlos.

- **Jugar** contra el motor (8 niveles), en modo *Entrenador en vivo* (te explica cada jugada, pistas, deshacer) o *Partida seria*.
- **Analizar** partidas: las tuyas aquí, pegando un PGN o importando tus últimas partidas de Lichess o Chess.com por usuario. Precisión, errores, gráfica y explicación en español de cada jugada.
- **Entrenar**: cada error tuyo se convierte en un ejercicio con repetición espaciada (vuelve a 1, 3, 7, 16 y 35 días).
- **Anti-tilt**: tras 3 derrotas seguidas te propone parar o entrenar.

Todo funciona en el dispositivo: Stockfish 19 lite (WebAssembly) en un Web Worker y datos en `localStorage`. Sin servidor.

## Probar en local

```bash
cd ajedrez
python3 -m http.server 8000
# abre http://localhost:8000
```

Se necesita servirla por HTTP (no abrir el archivo directamente) para que el motor cargue.

## Archivos

- `index.html`, `style.css`: interfaz.
- `app.js`: pestañas Jugar, Analizar y Entrenar.
- `board.js`: tablero (pulsar o arrastrar, coronación).
- `engine.js`: envoltorio UCI de Stockfish.
- `coach.js`: clasifica jugadas y genera las explicaciones.
- `vendor/`: chess.js 1.4.0 (BSD-2) y Stockfish.js 19 lite single (GPLv3).

## Licencias

Stockfish es GPLv3: si distribuís la app con él, el código de la app debe publicarse también bajo una licencia compatible (o sustituir el motor).
