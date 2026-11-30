# Orca Plugins

**Pi Durable** añade un listado de agentes en inglés a Orca. Al seleccionar un agente local se abre **Pi Chat** en una pestaña central del workspace. **Details** muestra el historial guardado en SQLite y **Edit** permite cambiar las instrucciones, el nombre y el modelo conservando el identificador. [Guía completa de Pi Durable e instalación en inglés](plugins/pi-durable/README.md)

## Instalar Pi Durable

Instala el plugin en tu perfil habitual de Orca y pulsa **Set up local Pi** en su panel. El botón conecta el proveedor y arranca el servicio local. [Guía de instalación en Windows](docs/instalacion.md)

Para encontrar los plugins de este repositorio, abre **Settings → Plugins → … → Catalog sources…**. Añade `https://github.com/gvillarroel/orca-plugins.git` con la rama `main`. El catálogo aparecerá como **Orca Plugins**. [Actualizar una instalación anterior de Pi Durable](plugins/pi-durable/README.md#upgrade-an-existing-installation)

## Crear agentes con Pi

En un chat normal de Pi, también dentro de Orca, escribe el comando de la skill con la tarea que tendrá el agente.

```text
/skill:recruit Crea a Conservadora Aurora, con ID conservadora-aurora. Lleva el inventario del museo y consulta la ficha de cada obra antes de indicar su sala.
```

Pi genera las instrucciones y devuelve el ID y la ruta de `agent.json`. En Windows, este ejemplo crea `%USERPROFILE%\.pi-durable-orca\agents\conservadora-aurora\agent.json`. El listado **Pi Durable → Agents** se actualiza solo. Selecciona **Conservadora Aurora** para enviarle mensajes en su propio chat. [Skill de reclutamiento](integrations/pi-durable-provider/skills/recruit/SKILL.md)

El chat nativo usa las instrucciones, skills y herramientas que Pi carga en el workspace. Lo probamos con un museo ficticio, una herramienta que consulta la sala de una obra y una skill que añade un sello de catálogo. [Escenarios probados y cómo repetirlos](docs/pi-durable/escenarios.md)

## Evolucionar y borrar agentes

En **Details → Evolve** escribe un requisito y pulsa **Generate proposal**. Un agente editor recibe el código del agente seleccionado y prepara una nueva función JavaScript. Puedes elegir el modelo del editor por separado y usar **Add an example** para fijar un mensaje y la respuesta que esperas. El servicio ejecuta los ejemplos y comprueba que la propuesta conserve el comportamiento cubierto por las pruebas anteriores.

Con el editor `pi` puedes pedir una transformación nueva, por ejemplo «Añade un comando `/caps` que convierta su argumento a mayúsculas». Revisa **Proposed script** y **Passed checks**, y pulsa **Apply change**. **Active script → Restore previous script** recupera la versión anterior. El editor local `demo` también permite probar respuestas a frases exactas y comandos de conteo sin credenciales. [Guía de evolución](plugins/pi-durable/README.md#evolve-a-local-agent)

Para borrar un agente local, abre **Details → Edit → Delete agent…** y confirma el nombre y el ID que muestra Orca. El agente desaparece del listado, deja de aceptar mensajes y su ID queda reservado. Los historiales previos se conservan en SQLite y en las pestañas de Orca.

Cada plugin se distribuye desde su carpeta en `plugins/<id>/`. El catálogo raíz fija la versión, el commit y el hash de cada publicación. [Catálogo](orca-catalog.json) · [Licencia MIT](LICENSE)
