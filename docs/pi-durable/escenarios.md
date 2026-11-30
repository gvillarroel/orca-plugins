# Reclutar por comando y conversar con un agente de museo

Probamos si un usuario de Pi podía crear un agente desde su chat habitual, abrirlo en Orca y seguir usando las capacidades del proyecto. La prueba usó Pi Coding Agent 1.4.0 en Windows y un inventario temporal del museo Aurora. Las salas y los sellos se generaron al azar para cada ejecución.

| Escenario | Resultado observado |
| --- | --- |
| Escribir `/skill:recruit` con un nombre, un ID y una tarea | El modelo configurado `openai-codex/gpt-6.1-sol` llamó una vez a `create_durable_agent`. Comprobamos que el listado contenía un solo agente y abrimos la ruta devuelta. El archivo `agents/aurora-curator/agent.json` contenía el ID, las instrucciones generadas, el modelo `pi`, la revisión 1 y el script. |
| Consultar la ubicación de la obra A-17 | Pi ejecutó la herramienta personalizada `museum_lookup` y leyó la skill `museum-label`. Su respuesta incluyó la sala que devolvió la herramienta, el sello definido en `AGENTS.md` y el sello que solo figuraba en la skill. |
| Enviar una segunda consulta | En la misma sesión preguntamos por B-24. El agente volvió a ejecutar la herramienta y devolvió la sala de esa otra obra. |
| Salir y volver a la conversación | Reiniciamos la CLI y el servicio. El agente recordó las dos salas sin usar herramientas. Comprobamos los tres pares de mensajes en SQLite y que el archivo del agente conservaba su contenido. |
| Encargar una evolución | El editor `pi` escribió JavaScript para un nuevo comando `/caps`. Tras aplicar la propuesta comprobamos que cambió el script de `agent.json` y aumentó su revisión. El mismo agente devolvió `NUEVO AVISO` al recibir `/caps nuevo aviso`. |

### El recorrido dentro de Orca

En Orca Desktop 1.4.278 escribimos `/skill:recruit` en un chat normal de Pi y comprobamos que apareció **Harbor Watch** en el panel abierto sin pulsar **Refresh**. Abrimos el archivo `agents/harbor-watch-02d1/agent.json` y verificamos el ID. Después seleccionamos su fila y le pedimos leer el registro del puerto. Contestó que el buque Kestrel tenía el puesto `NORTH-62DF`. Al recibir un segundo mensaje, escribió una nota de despacho con el buque y el mismo puesto.

Este recorrido usó un proveedor de prueba local y un archivo real del workspace. El escenario del museo usó el modelo configurado en la cuenta de Pi. [Comando y listado](recruit-command.png) · [Dos mensajes en el chat de Harbor Watch](recruit-chat.png)

### Repetir la prueba con tu propio Pi

Necesitas Node.js 24, Pi y un modelo configurado que responda en una sesión normal. Desde la raíz de la versión 0.5.0, ejecuta los siguientes comandos. La opción `--live` usa tu cuenta de Pi y puede consumir cuota del proveedor.

```sh
npm --prefix runtime ci
node tests/scenarios/pi-live.mjs --live
```

El script crea un workspace, un inventario, una sesión de Pi y una base de datos temporales. El servicio escucha en un puerto libre. La prueba comprueba los resultados y elimina su carpeta temporal al terminar. También hay una prueba automática con proveedor local para herramientas, skills, imágenes, recuperación de sesión y restauración de un script. [Escenario con modelo real](../../tests/scenarios/pi-live.mjs) · [Pruebas nativas](../../runtime/native-pi.test.mjs)

### Qué conserva cada componente

Pi ejecuta el modelo y las herramientas y guarda su sesión completa. Pi Durable conserva la identidad, las instrucciones, la revisión del script y el intercambio público. Una herramienta en ejecución depende de que siga vivo el proceso de Pi. Las extensiones que dibujan una interfaz exclusiva de terminal dependen de las superficies que Orca ofrezca. Las capacidades de imagen y razonamiento dependen del modelo físico seleccionado en Pi.
