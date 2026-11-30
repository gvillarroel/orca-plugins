# Pi Durable 0.4.0 en un museo ficticio

Probamos si un usuario de Pi podía crear un agente desde su chat habitual, abrirlo en Orca y seguir usando las capacidades del proyecto. La prueba usó Pi Coding Agent 1.4.0 en Windows y un inventario temporal del museo Aurora. Las salas y los sellos se generaron al azar para cada ejecución.

| Escenario | Resultado observado |
| --- | --- |
| Pedir un agente en una conversación normal de Pi | El modelo configurado `openai-codex/gpt-6.1-sol` llamó a `create_durable_agent`. El servicio registró el perfil `aurora-curator` con instrucciones generadas y el modelo `pi`. |
| Consultar la ubicación de la obra A-17 | Pi ejecutó la herramienta personalizada `museum_lookup` y leyó la skill `museum-label`. Su respuesta incluyó la sala que devolvió la herramienta, el sello definido en `AGENTS.md` y el sello que solo figuraba en la skill. |
| Salir y volver a la conversación | Cerramos la CLI y reiniciamos el servicio. La misma sesión recordó el código de sala en una pregunta de seguimiento sin volver a consultar herramientas. Ambas respuestas figuraban en el historial SQLite. |
| Encargar una evolución | El editor `pi` escribió JavaScript para un nuevo comando `/caps`. Aplicamos la propuesta después de las comprobaciones. El mismo agente devolvió `NUEVO AVISO` al recibir el ejemplo nuevo `/caps nuevo aviso`. |
| Reclutar y chatear dentro de Orca Desktop 1.4.278 | Desde **Draft with Pi**, un segundo perfil de prueba generó **Exhibit Guide**. **Recruit agent** abrió la pestaña nativa. Pi leyó un archivo real del workspace y su respuesta con el código del depósito apareció también en **Details**. Para este recorrido de escritorio se usó un proveedor de prueba local compatible con OpenAI. |

El formulario muestra el perfil que Pi propuso antes de crearlo. En la segunda captura, la tarjeta **Read** de la pestaña central muestra el contenido del archivo y **Details** muestra la respuesta guardada. [Perfil generado por Pi](pi-recruit.png) · [Lectura del archivo y respuesta en Orca](pi-workspace-tool.png)

### Repetir la prueba con tu propio Pi

Necesitas Node.js 24, Pi y un modelo configurado que responda en una sesión normal. Desde la raíz de la versión 0.4.0, ejecuta los siguientes comandos. La opción `--live` usa tu cuenta de Pi y puede consumir cuota del proveedor.

```sh
npm --prefix runtime ci
node tests/scenarios/pi-live.mjs --live
```

El script crea un workspace, un inventario, una sesión de Pi y una base de datos temporales. El servicio escucha en un puerto libre. La prueba comprueba los resultados y elimina su carpeta temporal al terminar. También hay una prueba automática con proveedor local para herramientas, skills, imágenes, recuperación de sesión y restauración de un script. [Escenario con modelo real](../../tests/scenarios/pi-live.mjs) · [Pruebas nativas](../../runtime/native-pi.test.mjs)

### Qué conserva cada componente

Pi ejecuta el modelo y las herramientas y guarda su sesión completa. Pi Durable conserva la identidad, las instrucciones, la revisión del script y el intercambio público. Una herramienta en ejecución depende de que siga vivo el proceso de Pi. Las extensiones que dibujan una interfaz exclusiva de terminal dependen de las superficies que Orca ofrezca. Las capacidades de imagen y razonamiento dependen del modelo físico seleccionado en Pi.
