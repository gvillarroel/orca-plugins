# Instalar los plugins de este catálogo en Orca

Añade el catálogo una vez en el perfil de Orca que usas a diario. Después puedes elegir qué plugins instalar. Para usar **Pi Durable** en el chat nativo también necesitas su proveedor de Pi y el servicio local que guarda tus agentes.

## Añadir el catálogo e instalar el plugin

1. Abre **Settings → Plugins** en Orca Desktop. Si aparece **Turn on plugins**, actívalo.
2. Abre el menú de tres puntos **…** (**Plugin settings**) y selecciona **Catalog sources…**.
3. En **Git URL** pega `https://github.com/gvillarroel/orca-plugins.git`. En **Git ref** escribe `main`. Pulsa **Add source**. Cuando aparezca **Orca Plugins** entre los catálogos, cierra con **Done**.
4. En el filtro **All**, busca **Pi Durable** y selecciona **Review & install**. Comprueba que el editor es `gvillarroel`, revisa los permisos y pulsa **Install & enable**. El plugin ejecuta código local y usa el acceso al workspace y a los agentes para abrir Pi Chat. Su identificador es `gvillarroel.pi-durable`.

Pulsa **Open panel** o abre un workspace local y selecciona el icono de robot **Pi Durable** en la barra derecha.

## Conectar Pi en Windows

Necesitas Git, Orca Desktop 1.4.278 o posterior y Node.js 24 o posterior con npm. Si falta Pi, el instalador puede preparar Pi Coding Agent 1.4.0 cuando la carpeta global de npm pertenece a tu usuario y figura en `PATH`. [Orca Desktop](https://github.com/stablyai/orca/releases/tag/v1.4.278) · [Node.js 24](https://nodejs.org/download/release/latest-v24.x/) · [Git para Windows](https://git-scm.com/install/windows)

1. Pulsa **Search** en la barra superior de Orca. En **Jump to…**, escribe **Set up local Pi** y selecciona **Pi Durable: Set up local Pi** en **Actions & Settings**. El instalador verifica el commit aprobado en el catálogo, instala las dependencias, registra las skills y arranca el servicio local.
2. Abre **Pi Durable → Agents**. Cuando el listado se conecte, abre un chat nuevo de Pi para usar las skills. Tras actualizar el plugin o reiniciar Windows, vuelve a ejecutar el mismo comando de la paleta. El instalador reutiliza tu perfil y los datos en `%USERPROFILE%\.pi-durable-orca`.
3. Si actualizas desde 0.3.0 y su servicio sigue ejecutándose, usa **Ctrl+C** en la terminal que lo inició y vuelve a ejecutar el instalador. Desde el servicio 0.4.0, la actualización espera a que las conversaciones y evoluciones estén inactivas. Si Orca pide revisar el nuevo comando de la paleta al actualizar desde 0.5.0, revisa su nombre y confirma la actualización.

## Comprobar el primer chat

1. Abre un chat normal de Pi en el workspace. Usa un modelo que ya responda en tu Pi. Escribe el comando completo, incluso si Orca aún no lo ofrece en el autocompletado.

   ```text
   /skill:recruit Crea a Encargada de turnos, con ID encargada-turnos. Registra el nombre de quien está de guardia y recuérdalo cuando se lo pregunte.
   ```

2. Pi devuelve el ID y la ruta del archivo del agente. En este ejemplo puedes abrir `%USERPROFILE%\.pi-durable-orca\agents\encargada-turnos\agent.json` para ver sus instrucciones y su script activo.
3. En la barra derecha, abre **Pi Durable → Agents**. El listado se actualiza automáticamente. Selecciona **Encargada de turnos**. Envía `Marta está de guardia` y después `¿Quién está de guardia?` en esa pestaña. La segunda respuesta debe identificar a Marta. [Prueba completa con dos consultas y un reinicio](pi-durable/escenarios.md)

## Instalación manual en Windows

También puedes preparar Pi Durable desde PowerShell con el mismo usuario que abre Orca. Comprueba que tienes los requisitos.

```powershell
git --version
node --version
npm --version
pi --version
```

Para una primera instalación manual, descarga la versión en una carpeta estable y registra el proveedor desde la raíz de esa copia. Pi seguirá cargándolo desde allí. Si el comando de la paleta ya preparó esta carpeta, puedes pasar directamente al comando de arranque.

```powershell
$destino = Join-Path $env:LOCALAPPDATA 'Programs\Orca Pi Durable\0.6.0'
git clone --single-branch --branch pi-durable-v0.6.0 https://github.com/gvillarroel/orca-plugins.git "$destino"
Set-Location -LiteralPath $destino
pi install ./integrations/pi-durable-provider
npm --prefix ./runtime ci
```

Inicia el servicio desde cualquier ventana de PowerShell y déjala abierta mientras usas los agentes. **Este mismo comando sirve después de reiniciar Windows.**

```powershell
npm --prefix "$env:LOCALAPPDATA\Programs\Orca Pi Durable\0.6.0\runtime" start
```

Espera el mensaje `Pi Durable is ready on this computer.` El servicio escucha en `127.0.0.1:47896`. Puedes detenerlo con **Ctrl+C**. Tus agentes y sus conversaciones se guardan en `%USERPROFILE%\.pi-durable-orca`. Si ya tenías una versión anterior, puedes actualizar la copia existente y conservar esos datos. [Actualizar una instalación anterior](../plugins/pi-durable/README.md#upgrade-an-existing-installation)

## Si el plugin no aparece

| Qué ves | Qué comprobar |
| --- | --- |
| La búsqueda en **Settings → Plugins** no devuelve Pi Durable | Abre **… → Catalog sources…** en ese mismo perfil. Debe figurar **Orca Plugins**, con la URL de `gvillarroel/orca-plugins.git` y la rama `main`. Vuelve a **All** y busca de nuevo. |
| Pi Durable figura como instalado, pero no ves el icono | Si su ficha muestra **Enable plugin**, púlsalo. Abre un workspace local y despliega la barra derecha. También puedes abrir el panel con el comando de abajo. |
| El panel pide iniciar el servicio | Ejecuta **Pi Durable: Set up local Pi** desde la paleta. El listado se actualiza automáticamente al conectar. Si el puerto está ocupado por otro proceso, el instalador muestra el problema y conserva el proceso en ejecución. |
| Ves tu agente, pero el chat nativo no se abre | Con el servicio en ejecución y al menos un agente creado, ejecuta `pi --list-models pi-durable`. Busca el ID de tu agente. Si falta, repite `pi install ./integrations/pi-durable-provider` desde la copia descargada y verifica que Orca usa esa instalación de Pi. |

Con Orca Desktop abierto, este comando usa la ubicación habitual de Windows para abrir el panel en el workspace actual.

```powershell
& "$env:LOCALAPPDATA\Programs\Orca\resources\bin\orca.exe" plugin open gvillarroel.pi-durable --panel agents --environment local
```
