# Orca Plugins

**Pi Durable** muestra los agentes por nombre e ID en Orca. Selecciona uno para abrir su conversación. Reclutas y administras los agentes escribiendo comandos en un chat normal de Pi. [Guía de Pi Durable en inglés](plugins/pi-durable/README.md)

## Instalar Pi Durable

Instala el plugin en tu perfil habitual de Orca. En Windows, abre la paleta de comandos de Orca y ejecuta **Pi Durable: Set up local Pi** para conectar el proveedor y arrancar el servicio. [Guía de instalación en Windows](docs/instalacion.md)

Para encontrar los plugins de este repositorio, abre **Settings → Plugins → … → Catalog sources…**. Añade `https://github.com/gvillarroel/orca-plugins.git` con la rama `main`. El catálogo aparecerá como **Orca Plugins**. [Actualizar una instalación anterior de Pi Durable](plugins/pi-durable/README.md#upgrade-an-existing-installation)

## Crear agentes con Pi

En un chat normal de Pi, también dentro de Orca, escribe el comando de la skill con la tarea que tendrá el agente.

```text
/skill:recruit Crea a Conservadora Aurora, con ID conservadora-aurora. Lleva el inventario del museo y consulta la ficha de cada obra antes de indicar su sala.
```

Pi genera las instrucciones y devuelve el ID y la ruta de `agent.json`. En Windows, este ejemplo crea `%USERPROFILE%\.pi-durable-orca\agents\conservadora-aurora\agent.json`. El listado **Pi Durable → Agents** se actualiza solo. Selecciona **Conservadora Aurora** para enviarle mensajes en su propio chat. [Skill de reclutamiento](integrations/pi-durable-provider/skills/recruit/SKILL.md)

El chat nativo usa las instrucciones, skills y herramientas que Pi carga en el workspace. Lo probamos con un museo ficticio, una herramienta que consulta la sala de una obra y una skill que añade un sello de catálogo. [Escenarios probados y cómo repetirlos](docs/pi-durable/escenarios.md)

## Administrar agentes desde Pi

En un chat normal de Pi, usa el ID que aparece debajo del nombre del agente en Orca.

| Tarea | Mensaje de ejemplo |
| --- | --- |
| Ver la ficha, el historial reciente y la revisión | `/skill:inspect-agent conservadora-aurora` |
| Editar el perfil | `/skill:edit-agent conservadora-aurora Cambia su nombre a Guía Aurora y conserva sus instrucciones.` |
| Pedir un cambio en el script | `/skill:evolve-agent conservadora-aurora Añade /caps para devolver su argumento en mayúsculas.` |
| Consultar la propuesta | `/skill:evolve-agent conservadora-aurora status` |
| Aplicar la propuesta revisada | `/skill:evolve-agent conservadora-aurora apply <token>` |
| Restaurar el script anterior | `/skill:evolve-agent conservadora-aurora rollback <revisión-activa>` |
| Revisar el agente que vas a borrar | `/skill:delete-agent conservadora-aurora` |
| Confirmar el borrado | `/skill:delete-agent conservadora-aurora confirm` |

Pi devuelve el comando de aplicación con el token de la propuesta. Copia la línea que te da y envíala cuando quieras activar el cambio. Al borrar un agente, su fila y su archivo desaparecen. Los chats anteriores conservan los mensajes y el ID queda reservado. [Escenario de prueba](docs/pi-durable/escenarios.md)

Cada plugin se distribuye desde su carpeta en `plugins/<id>/`. El catálogo raíz fija la versión, el commit y el hash de cada publicación. [Catálogo](orca-catalog.json) · [Licencia MIT](LICENSE)
