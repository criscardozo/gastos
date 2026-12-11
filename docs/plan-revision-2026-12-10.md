# Revisión del proyecto — 10/12/2026

Tercera revisión completa, pedida por Cristian el 10/12/2026: «analiza todo el
proyecto, arma un plan para arreglar bugs, mejoras, correcciones, mejoras de
ui». Estado de partida: `main` en v1.19.0 (`d928088`), CI en verde.

**Esto es el plan, no los arreglos.** Regla de `docs/reglas/codigo.md`: en una
revisión primero se presenta lo encontrado y Cristian decide qué se hace.

Cómo se hizo: tres revisores leyeron el código en paralelo (iOS, web, e
infra/reglas/scripts/ingesta), sin editar ni ejecutar nada, y con la revisión
del 1/12 como lista de lo que NO había que volver a reportar. Aparte se miró el
estado operativo (CI, deploys, backups, alertas, producción) y la UI en
capturas: las siete pantallas de la web a 1440 px (claro, y cuatro en oscuro) y
Gastos, Servicios, Tarjetas y Ajustes en el simulador.

Los ids siguen la numeración de la revisión anterior para no chocar con ella:
`IOS-21…`, `WEB-21…`, `INF-11…`, `OPS-1…`, `W-UI-21…`, `I-UI-21…`.

**Qué quiere decir "verificado":** *leído* = seguí el camino en el código y el
defecto está; *medido* = lo vi fallar o lo medí; *reportado* = lo dice el
revisor y hay que reproducirlo antes de arreglar. Ningún bug de código se
reprodujo en un dispositivo todavía.

---

## 1. Resumen

No hay nada grave ni de seguridad: ningún camino para que alguien de afuera lea
o escriba datos del hogar. Lo que hay son nueve cosas que conviene arreglar
pronto, y una lista larga de bajo riesgo.

| | Qué | Por qué importa |
|---|---|---|
| OPS-1 | El `firebase` global de la máquina no arranca | `pnpm emulators` y el comando de deploy de reglas del CLAUDE.md fallan hoy |
| OPS-2 | 20 alertas nuevas de Dependabot | 2 de `dompurify` llegan al navegador |
| OPS-3 | El backup local de launchd no corre desde el 19/11 | Queda solo el remoto |
| INF-11 | Un segundo cargo igual en días seguidos se pierde | El gasto queda sin verificar y nada avisa |
| IOS-21 | Guardar la verificación sin cambiar el USD reabre el cargo | Puede terminar en un gasto duplicado |
| IOS-22 | Al arrancar el período antes, el iPhone sigue mostrando el viejo | El gasto de hoy no aparece en la lista |
| IOS-24 | Al abrir la app, las reglas pueden correr antes del emparejado | Una compra contada dos veces |
| WEB-21 | Fecha a medio escribir en "Vence el" guarda otra fecha | El servicio quincenal queda corrido hasta 13 días |
| INF-15 | La guarda de "backup reciente" mira la fecha del archivo | `restore --production` puede pasar sin backup real |

---

## 2. Operación (medido el 10/12)

En orden y sin novedad: CI verde en `d928088`; Vercel en Ready; las reglas
desplegadas son las del repo (`rules:drift`); períodos de producción
encadenados, 0 problemas; backup remoto semanal en verde (el último, 10/12).

- **OPS-1 · El `firebase` global no arranca. Medido.** `/usr/local/bin/firebase`
  es un binario x86_64 y la máquina (macOS 27.2.1) ya no tiene Rosetta:
  `sh: /usr/local/bin/firebase: Bad CPU type in executable`. El 7/12 todavía
  funcionó (desplegué reglas con él). Rompe `pnpm emulators` (script de la raíz)
  y el comando de deploy que documenta `CLAUDE.md`. `pnpm test:rules` no se ve
  afectado: usa el firebase-tools del workspace.
  **Arreglo:** que los scripts de la raíz llamen al firebase-tools del workspace
  (`firebase/rules-tests/node_modules/.bin/firebase`, que es como corre CI),
  agregar un `pnpm deploy:rules`, y corregir `CLAUDE.md` y
  `~/.cache/gastos-ux/up.sh`. Así no depende de nada instalado a mano.
- **OPS-2 · 20 alertas de Dependabot abiertas (2/12 y 6/12).**
  - `dompurify` < 3.5.0 (alta) y < 3.4.18 (media): **llega al navegador** vía
    jspdf. Hoy resuelve 3.4.17; subir el override a `^3.5.0` (misma major).
  - `tar` 7.5.22, 18 alertas (17 altas): herramienta de desarrollo. Una se
    arregla en 7.5.24; las otras 17 solo en 8.0.0, que es un salto de major
    dentro del árbol de otro paquete. Hay que ver quién lo trae y decidir entre
    override a 8 (probando `test:rules` y `backup`) o descartarlas como las de
    `minimatch`.
- **OPS-3 · El backup local no corre desde el 19/11. Medido.** El log
  (`~/Library/Logs/gastos-backup.log`) no cambia desde el 19/11 06:01; faltan
  los jueves 26/11, 3/12 y 10/12. El dump del 1/12 es uno corrido a mano. El
  agente está cargado y su último exit fue 0, así que no falla: no se dispara
  (lo más probable, la Mac dormida a las 6:00). El remoto lo cubre.
  **Opciones:** (a) dejarlo y anotarlo, (b) que `upd` lo corra, como hace con la
  instalación en el iPhone, (c) sacarlo.
- **OPS-4 · Firma del iPhone:** vence el 14/12 03:15 UTC. No es un hallazgo, es
  un recordatorio.

---

## 3. Bugs

### iOS

- **IOS-21 · Guardar la verificación sin cambiar el USD reabre el cargo del
  banco. Leído. Media.** `App/AppModel.swift:1210-1214`:
  `setExpenseVerification` llama a `reopenChargeBehind` siempre. La web solo lo
  hace si la cifra cambió (`app/gastos/page.tsx:475`,
  `previous.usdCents !== usdCents`). Abrir un gasto verificado y tocar Guardar
  borra las dos marcas del cargo: vuelve a pendiente con el gasto todavía
  verificado, y una regla recurrente que coincida con el comercio puede cargar
  un segundo gasto. **Arreglo:** la misma guarda que la web.
- **IOS-22 · Después de "arrancar el próximo período antes", Resumen y Gastos
  siguen en el período que terminó. Leído. Media.** `AppModel.swift:597-598`
  solo recoloca `viewedPeriodIndex` si era nil o no había períodos. Al agregar
  un período el índice viejo apunta al terminado: el gasto de hoy se guarda en
  el nuevo y la lista muestra el viejo, hasta paginar, cambiar de día o
  relanzar. **Arreglo:** seguir el período visto por `startDate`, como
  `lib/period-selection.ts:63` en la web (que tiene tests; iOS no tiene gemelo).
- **IOS-23 · "Gastado este mes" puede no incluir el gasto recién cargado.
  Reportado. Baja-media.** `AppModel.swift:707-711` pide el total al servidor
  cuando cambia la firma del libro, que pasa con el snapshot local pendiente; si
  el agregado llega antes de que la escritura confirme, la excluye, y el
  snapshot confirmado firma igual. Mismo orden en `loadPastTotals`, que además
  descarta un pedido si hay otro en curso (`:769`).
- **IOS-24 · Con la app abierta, las reglas pueden correr antes de que el
  emparejado automático haya visto los gastos. Reportado. Baja-media.**
  `AppModel+Recurring.swift:111` espera reglas y cargos, no el primer snapshot
  de gastos. Arranque en frío con un cargo pendiente cuyo gasto de Wallet existe
  y una regla para ese comercio: la regla carga `auto_<id>` y descarta el cargo;
  cuando llegan los gastos ya no hay nada que emparejar. `BankAlerts.refresh` sí
  respeta el orden. **Arreglo:** esperar el primer snapshot y llamar a
  `autoMatchIfConfident()` antes de las reglas.
- **IOS-25 · El widget, tras un refresco en segundo plano, no cuenta gastos con
  fecha futura. Leído. Baja.** `Services/BankAlerts.swift:189,201` traen gastos
  hasta hoy y `publishWidget` (`:320`) los suma contra el período entero.
- **IOS-27 · Los totales no coinciden después de borrar una categoría con
  gastos. Leído. Baja; igual en la web.** La suma local trata una categoría
  desconocida como presupuestada (`AppModel+Derived.swift:59-61`); los agregados
  del servidor filtran por `categoryId in budgetedIds`
  (`FirestoreService.swift:1148`, web `hooks.ts:718`) y la dejan afuera.
  Necesita una categoría excluida del presupuesto y otra borrada con gastos.
- **IOS-28 · Una lectura fallida se dibuja como lista vacía en cuatro lugares.
  Leído. Baja.** El arreglo del IOS-9 anterior cubrió solo el período actual.
  Siguen devolviendo `[]`: `listenServices` (`FirestoreService.swift:1254-1270`),
  los gastos de Servicios (`ServicesView.swift:428`), el período visto
  (`AppModel.swift:738`) y `listenCardStatements` (`:1512`). La alerta aparece,
  pero la pantalla de abajo dice "no hay nada".
- **IOS-29 · Servicios se queda con el mes en que se abrió. Leído. Baja.**
  `ServicesStore.start` (`ServicesView.swift:406-434`) fija año, mes y rango una
  vez; abierta al cambiar el mes, muestra los estados del mes pasado contra los
  vencimientos de éste.

### Web

- **WEB-21 · Una fecha a medio escribir en "Vence el" guarda el servicio con la
  fecha anterior. Leído. Media. Es de la v1.19.0, mío.**
  `ui/date-input.tsx:58` solo avisa de una fecha completa y `:85` revierte el
  texto al salir; `service-dialog.tsx` arranca `anchorDate` en hoy. Escribir
  `18/12/26` y tocar Guardar: el diálogo se cierra con hoy como ancla y nadie ve
  el texto revertido. La misma forma existe en el diálogo de cargos de tarjeta y
  la fila de Gastos; acá es peor porque el valor por defecto es una fecha
  creíble. **Arreglo:** que DateInput informe "lo escrito no es una fecha" y
  Guardar quede deshabilitado mientras tanto.
- **WEB-22 · Un monto con más de dos decimales se redondea sin avisar. Leído.
  Baja.** `lib/money.ts:182-184`: `12.345` se guarda como 12.34. (El revisor
  también marcó `1.050` → $1.05; eso es correcto con el formato de la app, punto
  decimal sin miles.) Llega a todos los campos y a la importación CSV.
  **Arreglo:** rechazar más de dos decimales, con test.
- **WEB-25 · Guardar una regla recurrente espera al servidor antes de cargar
  los cargos que coinciden. Leído. Baja.** `app/gastos/page.tsx:907` y
  `recurring-rules-card.tsx:87` hacen `await addRecurringRule(...)` solo para
  tener el id. Es lo que prohíbe `firestore-free-tier.md` ("escribir y seguir").
  Se corrige solo en la próxima visita.
- **WEB-26 · Editar una regla cuya categoría está archivada carga en esa
  categoría y las reglas lo rechazan. Reportado. Baja.**
  `recurring-rules-card.tsx:91-106` no filtra archivadas; la corrida automática
  sí (`gastos/page.tsx:235`).
- **WEB-33 · El consentimiento para exportar sin verificar no se reinicia al
  ampliar el filtro de categorías. Leído. Baja.** `datos/page.tsx:166-172` lo
  reinicia solo al cambiar el rango.
- **WEB-32 · En el PDF, las notas con emoji, "→" o caracteres no latinos salen
  como basura. Reportado. Baja.** `lib/export/pdf.ts` usa Helvetica.

### Las dos plataformas (servicios quincenales, v1.19.0)

- **SVC-1 · El segundo pago de un servicio quincenal no se puede vincular.
  Leído.** La oferta "vincular este gasto" solo aparece si no hay ningún cobro
  (`servicios/page.tsx:436`, `ServicesView.swift:58`). Con el primero cargado,
  la fila queda en "1 de 2" para siempre. **Arreglo:** ofrecerla mientras falten
  cobros.
- **SVC-2 · "El gasto dice…" compara solo el primer cobro del mes. Leído.** Si
  el precio sube en la segunda quincena no se ofrece "Usar ese importe" hasta el
  mes siguiente (`lib/services.ts:280-283` y su gemelo). Se cambia primero el
  vector: comparar el último cobro contado.
- **SVC-3 · Un gasto de Servicios con la nota vacía aparece como fila en blanco
  con botón "vincular".** `unmatchedExpenses` no saltea notas vacías.

### Ingesta, reglas y scripts

- **INF-11 · Un segundo cargo igual en días seguidos se toma por "ya cargado",
  a cualquier hora. Leído. Media.** `Code.gs:156-161` y
  `FirestoreService.swift:974-982` dan por cargado un cargo con los mismos
  centavos de USD y tarjeta el día anterior o siguiente. El comentario del
  vector acepta ese costo "cerca de la medianoche"; el código lo aplica todo el
  día. El mismo café dos días seguidos: el segundo nunca entra y el gasto queda
  sin verificar. **Arreglo:** la ingesta cuenta al vecino solo si lo cargó la
  notificación (`source: "notification"`); iOS, solo si el vecino no tiene
  `source` o el atajo corre cerca de medianoche. Vector primero.
- **INF-15 · La guarda de "backup de producción reciente" confía en la fecha y
  el nombre del archivo. Leído. Media.** `scripts/lib/backups.mjs:19-23`.
  Copiar dos dumps viejos a `backups/` (el `cp` les pone fecha de hoy) alcanza
  para que `restore --production` pase sin un backup del estado actual. Lo
  mismo `check-periods --fix`. **Arreglo:** leer `exportedAt` y `source` del
  dump.
- **INF-18 · `chargeExists` toma cualquier respuesta que no sea 200 como "no
  está". Leído. Baja.** `Code.gs:413-427`. Un 429/503 pasajero termina en el
  duplicado que cerró el INF-3 anterior. 200 = está, 404 = no está, el resto se
  reintenta.
- **INF-19 · Un mail de compra ilegible se descarta solo a las 36 h y la corrida
  vuelve a verde sin que nadie arregle nada. Leído. Baja.** `Code.gs:128-133`
  revisa la antigüedad antes de clasificar; contradice su propio comentario y el
  README.
- **INF-12 · La valla de tres días de los períodos no cubre borrar y volver a
  crear. Reportado. Baja.** `firestore.rules:719-720` deja borrar cualquier
  período sin `confirmedAt` y crear el mismo id con otro `endDate`. Solo un
  miembro puede hacerlo. Una condición más y un test.
- **INF-17 · Un restore que falla a mitad no dice hasta dónde llegó.**
  `scripts/restore.mjs:157-165`.
- **INF-16 · Las guardas de producción de `restore`, `backup`, `check-periods`
  y `set-version` no tienen tests**, y `check-periods.mjs:38-54` tiene su propia
  copia del id del proyecto y de la ruta de credenciales.
- **INF-20 · El freno del ping se marca antes de comprobar la frescura:** un GET
  anónimo cada 29 s deja "Traer ahora" respondiendo `throttled`. No cuesta nada;
  alcanza con una frase en el README.

---

## 4. Mejoras

### Lógica duplicada sin vectores compartidos

- **WEB-27 · El parseo de montos.** `parseAmountToCents` (TS) y
  `AmountInput.setDisplay` (Swift) implementan la misma regla y ya difieren:
  Swift trunca a dos decimales, TS redondea. Va con WEB-22.
- **IOS-DIV-3 ·** `PeriodGate`, `PeriodSource` y `LedgerSignature` están dos
  veces con tests separados. Hoy coinciden.
- **IOS-DIV-4 / WEB-28 ·** Un `anchorDate` malformado: Swift cae a hoy, TS lo
  pasa crudo, la web lo lee como mensual. Las reglas lo impiden; falta el vector.

### Código

- **WEB-29 ·** Sacar del diálogo de servicio la conversión formulario →
  `ServiceInput` a una función pura con tests (hoy la cubre un solo E2E).
- **WEB-30 ·** Al cambiar la frecuencia, sembrar los campos: de mensual a
  quincenal, la fecha debería ser el próximo vencimiento de la regla, no hoy; de
  quincenal a mensual, el día debería ser el del ancla.
- **IOS-IMP-1 ·** Tocar el recordatorio diario abre Resumen y no la carga
  rápida; `ReminderService.swift:77` todavía dice lo contrario.
- **IOS-IMP-2 ·** `currentMonthRange` (`AppModel+Derived.swift:118`) rehace con
  `Calendar` lo que `PeriodLogic.monthRange` ya hace con vectores.
- **IOS-IMP-3 ·** `ServicesStore.statuses` se recalcula dos veces por fila más
  una para los totales.
- **IOS-IMP-4 ·** Borrar un gasto verificado deja su cargo marcado como asignado
  (las dos plataformas). Reabrirlo devolvería el USD al gasto que se vuelva a
  cargar.
- **IOS-IMP-5 ·** La lógica de IOS-21, 22 y 24 vive en `App/`, fuera del target
  de tests. Moverla a `Core` como funciones puras es lo que permite testearla
  (y cierra de paso la "mejora iOS 5" que quedó abierta el 2/12).
- **IOS-IMP-6 ·** El reloj ofrece una categoría de fábrica borrada; el gasto cae
  en "Otros".
- **OPS-5 ·** `seed-emulator.mjs:433` siembra una regla con la categoría
  `"food"`, que no existe (es `cafe`). Por eso el gasto automático cae en
  "Otros" en el simulador y Ajustes muestra el id crudo.

### CI, dependencias y documentación

- **INF-21 ·** `npx wait-on` es la única descarga sin fijar del CI: no está en
  el lockfile ni pasa por la cuarentena de pnpm.
- **INF-22 ·** Casi todos los overrides de `pnpm-workspace.yaml` ya son pisos
  que los padres cumplen solos, y dos comentarios quedaron falsos (`postcss`,
  `dompurify`). El único que sigue forzando algo es `exceljs>uuid`. `qs` empuja
  a express fuera de su propio rango (`~6.16.0` → 6.17.1). Limpiarlos necesita
  probar que el lockfile no se mueve.
- **INF-13 ·** El encabezado de `firestore.rules` describe el modelo viejo
  (`:46-112`): ids de Gmail, sin quincenal ni `anchorDate`, sin `usdCents`.
  Reducirlo a un puntero a `shared/schema.md`.
- **INF-14 ·** `shared/schema.md` se contradice sobre `cardCharges`: una sección
  dice que no se relacionan con `bankCharges` y otra describe cómo se cargan
  desde ahí.
- **INF-23 ·** Pasajes viejos: el README de la ingesta (`:163-166`, `:176`),
  `docs/setup.md:244` y `:356`, y los comentarios de `ci.yml` que hablan de un
  repo privado.
- **WEB-34 ·** Comentario viejo: `service-dialog.tsx:201` dice cinco
  frecuencias; son seis.
- **I-UI-23 ·** Nueve claves del catálogo de iOS sin uso (`bank.empty`,
  `bank.hint`, `summary.betweenUs`, etc.).
- Siguen abiertas del 2/12, sin cambios: tests de `run`/`runLocked` de la
  ingesta, la deriva de índices, e INF-7 (riesgo aceptado; lo cerraría App
  Check).

---

## 5. UI

### Web (escritorio; mirado en capturas salvo donde dice "del código")

- **W-UI-21 · `--over` usado como color de texto no llega a AA. Del código,
  medido por el revisor:** 3.91:1 sobre `--surface`. El token para texto es
  `--over-text` (5.20:1). En `service-dialog.tsx:296`, `card-dialogs.tsx:349` y
  `:480`, `cards-card.tsx:186`, `ajustes/page.tsx:710` ("Cerrar sesión"). El
  test de contraste no los ve porque son estilos en línea.
- **W-UI-22 · En Tarjetas, "Agregar" está gris y nada dice por qué.** Hay que
  elegir VISA o Mastercard primero. En iOS ese botón ya dice "Elegí la tarjeta"
  (I-UI-5 del 2/12); la web quedó atrás.
- **W-UI-23 · El importe en pesos se lee mal: `$ 435559.00`.** Sin separador de
  miles fue decisión de Cristian del 2/10 para el AUD; con seis cifras en ARS
  cuesta leerlo. Vale para la web y para iOS. **Es una pregunta, no un arreglo.**
- **W-UI-24 · En Ajustes, los interruptores de categorías quedan a media
  tarjeta**, con un hueco a la derecha, en vez de alineados al borde.
- **W-UI-25 · Un botón de solo ícono (↻) en las filas del banco de Gastos**, y
  el mismo ícono en las reglas de Ajustes, sin texto. No se entiende qué hace
  sin pasar el mouse.
- **W-UI-26 · Ajustes muestra el id crudo de una categoría que no existe**
  ("Café · food") en vez de "Otros". Solo se ve con datos rotos (OPS-5).
- **W-UI-27 · Los diálogos se cierran con una flecha hacia abajo anunciada como
  "Cancelar". Del código.** Once diálogos; en escritorio son modales centrados,
  no hojas. Una X con "Cerrar" diría lo que hace.
- **W-UI-28 · Borrar un cargo de tarjeta no pide confirmación; borrar un
  servicio sí. Del código,** `card-dialogs.tsx:~345`. Hay que mirar si la página
  confirma.
- **W-UI-29 · Guardar deshabilitado sin decir por qué. Del código:** el diálogo
  de servicio con la fecha vacía, y el de fechas del resumen cuando el cierre es
  anterior al inicio.
- **W-UI-30 · El calendario del campo de fecha no se alcanza con teclado. Del
  código,** `date-input.tsx:93-101`. Escribir funciona.
- **W-UI-31 · En Inicio, con dos períodos, las barras de "Tendencia" ocupan
  todo el ancho** (unos 280 px cada una). Un ancho máximo por barra.

### iOS

- **I-UI-21 · Las dos acciones de Atajos están solo en español. Del código.**
  `LogPaymentIntent.swift:18-41,194-195` y `LogBankChargeIntent.swift:21-33,
  159-160`: títulos, parámetros y errores con literales, sin entrada en el
  catálogo.
- **I-UI-22 · El recordatorio diario conserva el idioma viejo. Del código.** El
  texto se fija al programarlo (`ReminderService.swift:66`) y cambiar el idioma
  no lo reprograma.
- **I-UI-24 · La hoja de "Gastos recurrentes" se abre sola encima de cualquier
  pantalla al iniciar.** Mirado: tapó las cinco capturas. Es el diseño actual;
  la pregunta es si debería esperar a que estés en Gastos.
- Gastos, Servicios, Tarjetas y Ajustes: mirados en el simulador, sin problemas
  nuevos. Resumen no se llegó a capturar (lo tapó la hoja).

---

## 6. Orden sugerido

**Tanda 1 — lo operativo, que hoy estorba** (chico, sin versión):
OPS-1, OPS-2 (dompurify seguro; `tar` según lo que se decida), OPS-5.

**Tanda 2 — bugs que tocan plata o datos** (v1.19.1):
INF-11, IOS-21, IOS-22, IOS-24, WEB-21, SVC-1, SVC-2, SVC-3, INF-18.
Antes de cada uno: reproducirlo. IOS-21/22/24 llevan su lógica a `Core` para
poder testearla (IOS-IMP-5).

**Tanda 3 — el resto de los bugs** (v1.19.2):
IOS-23, IOS-25, IOS-27, IOS-28, IOS-29, WEB-22 + WEB-27, WEB-25, WEB-26,
WEB-33, INF-12, INF-15, INF-17, INF-19.

**Tanda 4 — UI** (v1.20.0 si entra algo visible nuevo):
W-UI-21, 22, 24, 25, 27, 28, 29, 31; I-UI-21, 22; WEB-30.

**Tanda 5 — limpieza y documentación** (sin versión):
INF-13, 14, 16, 20, 21, 22, 23; WEB-29, 32, 34; IOS-IMP-1, 2, 3, 4, 6;
I-UI-23; W-UI-26, 30; los vectores de IOS-DIV-3 y DIV-4.

## 7. Lo que tiene que decidir Cristian

1. **`tar` (OPS-2):** ¿override a la major 8 probando, o descartar las 17 como
   riesgo tolerable de herramienta de desarrollo?
2. **Backup local (OPS-3):** ¿dejarlo, colgarlo de `upd`, o sacarlo?
3. **Pesos (W-UI-23):** ¿separador de miles solo para ARS, o se queda así?
4. **Hoja de recurrentes (I-UI-24):** ¿sigue abriéndose sola en cualquier
   pantalla?
5. **Qué tandas se hacen.**

## 8. Qué se hizo (11/12/2026)

Cristian, 11/12/2026: «hace todas las tandas», con estas respuestas a la
sección 7: `tar` salta a la major 8; el backup local se saca («que solo quede
en github»); los pesos siguen sin separador de miles; la hoja de recurrentes
«ya no» se abre sola.

"Con test" quiere decir que el test se vio fallar con el error puesto de nuevo
donde se indica; los visuales se miraron en captura.

| Tanda | Versión | Puntos |
|---|---|---|
| 1 | sin versión (`cf1baa3`) | OPS-1 (`pnpm emulators` y `pnpm deploy:rules` usan el firebase-tools del workspace), OPS-2 (`dompurify` ^3.5, `tar` ^8), OPS-3 (launchd fuera; el plist quedó en `~/.cache/gastos-ux/retired/`), OPS-5 |
| 2 | v1.19.1 | INF-11 (vector nuevo, ingesta + iOS; visto fallar), INF-18 (test con UrlFetchApp falso; visto fallar), INF-19, IOS-21 (función pura + test), IOS-22 (`PeriodSelection` + tests), IOS-24 (vive en `App/`: solo compila), WEB-21 (E2E), SVC-1/2/3 (vectores; vistos fallar), W-UI-21/29/30 |
| 3 | v1.19.2 + reglas desplegadas | IOS-23, IOS-25, IOS-27 (las dos plataformas; total menos excluidas), IOS-28, IOS-29, WEB-22 (test), WEB-25, WEB-26, WEB-33, INF-12 (test de reglas; visto fallar), INF-15 (tests), INF-17 (restore probado contra el emulador) |
| 4 | v1.20.0 | I-UI-24 (chip "Recurrentes" en Gastos; mirado en el simulador), I-UI-21, I-UI-22, IOS-IMP-1, W-UI-22/24/25/27/28/31 (mirados en captura), WEB-30 |
| 5 | v1.20.1 | INF-13, INF-14, INF-16 (`restore-guard` + tests; `check-periods` usa los helpers comunes), INF-20, INF-21, INF-22 (12 overrides fuera; lockfile: postcss 8.5.23, qs 6.16.2, sin advisories), INF-23, WEB-29 (`service-form.ts` + tests), WEB-32 (`winansi.ts` + test), WEB-34, IOS-IMP-2/3/4/6, I-UI-23, W-UI-26, DIV-3 (`small-twin-vectors.json`), DIV-4 (vector) |

**No verificado en un dispositivo real:** IOS-23, IOS-24, IOS-25 e IOS-28
dependen de tiempos de red o de una falla del servidor que el simulador no
provoca; compilan y la lógica que se pudo sacar a `Core` tiene test. Las
traducciones de las acciones de Atajos (I-UI-21) no se miraron con el
teléfono en inglés.

**Apps Script:** publicado el 11/12/2026 con `pnpm ingest:push` (nuevo: clasp
en vez de pegar a mano), versión 9 en los dos deployments del web app.

Siguen abiertos, como el 2/12: tests de `run`/`runLocked` de la ingesta, la
deriva de índices, e INF-7 (riesgo aceptado). WEB-27 (vectores del parseo de
montos) no se hizo: el campo de iOS formatea mientras se escribe y no puede
tomar un tercer decimal, así que no hay dos implementaciones de la misma
regla que alinear; la web ahora rechaza lo que iOS no deja escribir.
