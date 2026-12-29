# Revisión del proyecto — 28/12/2026

Cuarta pasada, pedida por Cristian el 28/12/2026: «una pasada del proyecto y
buscar mejoras y/o bugs, arma un informe/plan». Estado de partida: `main` en
v1.20.2 (`84578ee`), CI en verde.

**Esto es el plan, no los arreglos** (`docs/reglas/codigo.md`).

Cómo se hizo: tres revisores leyeron el código en paralelo (iOS, web, e
infra/reglas/scripts/ingesta) sin editar ni ejecutar nada. Esta vez el encargo
principal fue buscar **regresiones** en lo que cambió desde la revisión del
10/12 (las cinco tandas, el push de la ingesta y el ícono), con las tres
revisiones anteriores como lista de lo que no había que repetir. Aparte se
miró el estado operativo y la UI en capturas (web: Servicios, Datos,
Estadísticas, Ajustes y los diálogos de Tarjetas; iPhone: las cinco pantallas).

Ids nuevos desde el 41: `IOS-41…`, `WEB-41…`, `INF-41…`, `OPS-11…`,
`W-UI-41…`, `I-UI-41…`.

**Qué quiere decir cada estado:** *medido* = lo vi fallar; *leído* = seguí el
camino en el código y el defecto está; *reportado* = lo dice el revisor y hay
que reproducirlo antes de arreglar.

---

## 1. Resumen

Nada de seguridad: ningún camino para que alguien de afuera lea o escriba. Pero
hay **una regresión seria que metí yo en la v1.19.1 y está en producción desde
el 11/12**:

| | Qué | Estado |
|---|---|---|
| **WEB-41** | En la web, una fecha TIPEADA en la fila de Gastos (alta o edición) se descarta y el gasto se guarda con la fecha que había | **Medido** |
| WEB-42 | "Estirar hasta" en la pantalla de arranque de período tiene el mismo defecto que arreglé en Servicios | Leído |
| IOS-41 | El freno de IOS-24 no se rearma al cambiar de período: el primer día puede duplicar una compra | Reportado |
| IOS-42 | Una regla puede cargar un cargo de BBVA antes de que exista el gasto de Wallet | Reportado |
| WEB-43 / IOS-43 | Borrar un gasto puede reabrir el cargo de OTRA compra con el mismo USD | Leído |
| INF-41 | El arreglo de INF-11 cubre solo el caso en que las dos fuentes informan la segunda compra | Leído |
| OPS-11 | 5 alertas de Dependabot abiertas; una es de `clasp`, que agregué yo | Medido |

### WEB-41, en detalle

Reproducido en el navegador contra el emulador: en `/gastos`, con la fecha en
`28/12/2026`, tipeé `29/12/2026`; al salir del campo volvió a `28/12/2026`, y
Guardar quedó habilitado.

- **Causa:** en `app/gastos/pieces.tsx:167-173` el campo de fecha avisa dos
  cosas en el mismo evento (la fecha nueva y "ahora es válida") y cada aviso
  hace `setForm({...form, …})` sobre la MISMA copia vieja del formulario. El
  segundo pisa al primero y devuelve la fecha anterior. Pasa siempre que el
  texto pasó por un estado inválido, o sea, al tipear una fecha entera.
- **No pasa** si se elige la fecha del calendario sin haber tipeado antes, ni
  al cambiar un solo dígito de una fecha ya válida. Los diálogos de Servicios
  y Tarjetas usan setters separados y no lo tienen.
- **Desde cuándo:** v1.19.1 (11/12), al arreglar WEB-21. Ningún test lo
  cubría: el E2E que tipea fechas tecla por tecla corre en Datos.
- **Qué pudo haber pasado con datos reales:** un gasto cargado desde la web
  con la fecha tipeada quedó con la fecha de ese día. No hay forma de
  distinguirlo en la base. Si cargaste gastos con fecha atrasada desde la web
  entre el 11/12 y hoy, conviene mirarlos.
- **Arreglo:** un solo `setForm` por evento (que el campo informe valor y
  validez juntos, o actualización funcional), y un E2E que tipee la fecha en
  la fila de Gastos y afirme la fecha guardada.

---

## 2. Operación (medido el 28/12)

En orden: CI verde en `84578ee`; Vercel desplegado; las reglas desplegadas son
las del repo; períodos de producción encadenados, 0 problemas; backup remoto
semanal en verde (23/12); la ingesta corre la versión `2026-12-11` (último
latido hoy 12:02 UTC); 5 cargos del banco, ninguno pendiente, todos llegados
por la notificación. En producción no hay ningún servicio quincenal todavía.

- **OPS-11 · 5 alertas de Dependabot abiertas.**
  - `zod` < 4.6.6 (alta, #44 reabierta): la trae `clasp` 3.4.1 (zod 3.25.76),
    que agregué el 11/12. Es herramienta de desarrollo; el arreglo está en la
    major 4. Ver si un clasp más nuevo lo sube; si no, descartar con motivo.
  - `vite` < 7.3.8 (crítica): de desarrollo (vitest). Resuelve 7.3.7; hay que
    volver a poner el override en `^7.3.8`, que saqué en INF-22 porque
    entonces no forzaba nada.
  - `semver` 6.3.1 → 6.3.2 (media) y `hono` < 4.13.26 (baja): de desarrollo,
    dentro de la misma major.
  - `unzipper` ≤ 0.12.4 (alta): la misma familia que descarté el 11/12
    (exceljs solo escribe; nunca extrae un zip).
- **OPS-12 · Los PRs automáticos de Dependabot siguen fallando** (17, 22 y
  23/12). Cristian lo sacó el 1/10; las alertas siguen llegando pero cada una
  dispara un job que falla. Es ruido en la lista de corridas, no un costo.
- **OPS-13 · Firma del iPhone:** vence el 4/1.

---

## 3. Regresiones y bugs

### Web

- **WEB-41** — arriba. **Medido. Alta.**
- **WEB-42 · "Estirar hasta" guarda otra fecha. Leído. Media.**
  `start-period-screen.tsx:254-259`: el campo no avisa validez y el
  formulario guarda. Tipear `20/12/26`, o una fecha fuera del máximo, y
  confirmar estira el período hasta la fecha que estaba. Estirar mueve un
  límite de período y no tiene vuelta atrás.
- **WEB-43 · Borrar un gasto puede reabrir el cargo de otra compra. Leído.
  Baja; igual en iOS (IOS-43).** Lo amplié yo en la v1.20.1 (IOS-IMP-4).
  `gastos/page.tsx:503` solo excluye los gastos de una regla;
  `chargeToReopen` toma cualquier cargo asignado con el mismo USD a ±3 días.
  Un gasto hecho con "Crear gasto", uno verificado a mano, o uno cuyo cargo ya
  se barrió, no tienen cargo asignado propio: si hay otro con el mismo USD,
  vuelve a pendiente ese, con su gasto todavía verificado, y una regla lo
  puede cargar de nuevo. `submitEdit` ya usa la guarda correcta
  (`chargeIdFromAutoExpense`); `removeExpense` y `submitVerify` no.
- **WEB-44 · Una elección vieja en el panel del banco pisa un gasto ya
  verificado. Leído. Baja.** `bank-charges-panel.tsx:236`: si elegís el gasto
  X en una fila sin asignar y X se verifica por otro lado, el desplegable
  muestra "Ninguno" pero "Asignar" sigue apuntando a X.
- **WEB-45 · El diálogo de servicio puede trabar Guardar con una fecha válida
  a la vista. Leído. Baja, caso angosto.** `service-dialog.tsx:108-116`.
- **WEB-46 · Elegir en el calendario la misma fecha ya guardada, después de
  tipear basura, deja el campo en inválido. Reportado.**

### iOS

- **IOS-41 · El freno de IOS-24 es un pestillo que sobrevive al cambio de
  período. Reportado. Media.** `AppModel.swift:711` pone
  `currentExpensesLoaded` y solo se limpia al cerrar sesión. El primer día de
  un período, hasta que responde el listener nuevo, la app cree tener los
  gastos y tiene los del período anterior: una regla puede cargar una compra
  de Wallet por segunda vez, y el widget y el reloj pueden recibir
  "presupuesto nuevo menos lo gastado en el período viejo". **Arreglo:**
  limpiar la marca y la lista donde cambia el rango.
- **IOS-42 · Una regla puede cargar el cargo de BBVA antes de que exista el
  gasto de Wallet. Reportado. Media.** Si "Cargo del banco" llega primero,
  con la app abierta la regla carga `auto_<id>` enseguida; segundos después
  "Cargar pago" crea el gasto y queda sin verificar. Una compra, dos gastos.
  Necesita una regla para un comercio que también se paga con el teléfono.
  **Arreglo propuesto:** que un cargo llegado por notificación espere unos
  minutos antes de entrar a las reglas, en las dos plataformas, vector primero.
- **IOS-43** — el gemelo de WEB-43.
- **IOS-44 · IOS-23 quedó arreglado para altas y ediciones, no para
  borrados. Reportado. Baja.** Un documento borrado no está en el snapshot,
  así que nunca "se confirma".
- **IOS-45 · El chip de recurrentes puede contar una pregunta que ya no
  aplica. Reportado. Baja.** Si el cargo se resuelve a mano en Gastos
  mientras espera, responder la hoja escribe un gasto para un cargo ya
  asignado. Solo sin tasa aprendida.
- **IOS-46 · Servicios puede quedar escuchando sin estar en pantalla.
  Reportado. Baja.** El reinicio por cambio de mes (IOS-29) corre aunque la
  pantalla ya se cerró.
- **IOS-47 · IOS-28 quedó a medias en Tarjetas. Leído. Baja.**
  `CardsView.swift:504`: una primera lectura rechazada deja "cargando" para
  siempre; `listenCardCharges` sigue devolviendo lista vacía ante un error.
- **IOS-48 · Sin período en curso, la web muestra el más nuevo y el iPhone
  no muestra nada. Leído.** Se llega abriendo sin conexión el primer día de
  un período. `PeriodSelection` no comparte vectores con la web.

### Ingesta, reglas y scripts

- **INF-41 · La segunda compra igual en días seguidos todavía se pierde si
  llega por una sola fuente. Leído. Baja-media.** El arreglo de INF-11
  distingue por quién CREÓ el documento. Lunes por notificación, martes solo
  por mail (el atajo no corrió): el mail ve un vecino "de la otra fuente" y lo
  da por cargado. Es mejor que antes (se perdía siempre), pero sigue callado.
- **INF-42 · `pnpm ingest:push` puede dejar publicado a medias sin decirlo.
  Leído. Baja.** Si falla el segundo deployment, el código ya está subido y
  un web app quedó en la versión vieja; el error es solo la salida de clasp.
  Además no borra su carpeta temporal y no tiene test.
- **INF-43 ·** El número de versión se lee con una expresión que se rompe
  cuando clasp lo imprima con separador de miles (versión 1000). Hoy va por
  la 9.
- **INF-45 / INF-46 · Dos puertas que la valla de tres días no cubre.
  Leído. Solo un miembro.** Cambiar el monto de un período confirmado hace un
  año, y CREAR un período viejo que pise a los que siguieron. Una línea cada
  una; decidir si vale la pena dado «no necesito que las reglas sean tan
  estrictas».
- **INF-52 ·** El web app corre como "quien lo despliega": un push desde una
  sesión de clasp con otra cuenta haría que "Traer ahora" lea otro buzón.
  El script podría comprobar la cuenta antes. Reportado.
- **INF-44 ·** `check-periods` carga la config fuera de `run()`: con un
  `project.json` roto muestra un stack trace.

---

## 4. Mejoras

- **WEB-51 ·** El E2E que le faltó a WEB-41 (va con el arreglo).
- **WEB-47 / IOS-48 ·** Vectores compartidos para `verificationTakenBack` y
  la selección de período, que hoy tienen tests separados.
- **WEB-48 ·** El total de un período pasado se puede cebar con una lectura
  parcial de la caché y verse bajo hasta 60 s.
- **WEB-50 ·** Un test que diga que `12,345` → 12345.00 es intencional, ahora
  que `12.345` se rechaza.
- **INF-50 · La cadena del ícono tiene números repetidos a mano**
  (`REACH`, el tamaño de la casa) y nada que avise si se desfasan. Un modo
  `--check` de `build-icon.py` puede correr gratis en CI.
- **INF-51 ·** A los generadores del ícono les falta decir qué instalar:
  `fonttools` no está en el Python del sistema y el `pip install` que dice el
  comentario lo rechaza Homebrew.
- **IOS-50 ·** Cerrar sesión no limpia el estado de las reglas ni el contexto
  del reloj.
- **IOS-51, IOS-52, IOS-53 ·** Un recálculo por fila en Servicios, un
  comentario que quedó sobre la función equivocada, y el widget con una sola
  entrada por hora (una a la medianoche del hogar lo haría exacto).
- **IOS-49 ·** Desempate distinto entre plataformas al ordenar gastos sin
  vincular del mismo día. Solo el orden.

### Documentación que quedó vieja

- **INF-47, INF-48, INF-49 ·** `shared/schema.md`: dice que un período sin
  responder "se puede borrar" (ahora además tiene que ser reciente), que el
  script "se pega a mano", y tiene un párrafo en el lugar equivocado.
- **INF-55, INF-48 ·** El README de la ingesta y los encabezados de
  `Code.gs`, `parse.js`, `ping.js` y `config.js` todavía hablan de pegar.
- **INF-53 ·** `firestore.rules:742` remite a un encabezado que ya no existe.
- **INF-54 ·** `scripts/README.md` no menciona `push-ingest`, `check-periods`
  ni `seed-emulator`.
- **WEB-49 ·** Un comentario de `money.ts` dice que iOS todavía formatea
  distinto; ya no.

---

## 5. UI

Mirado en capturas: sin problemas nuevos en la web ni en el iPhone. Lo que
sigue sale del código.

- **W-UI-41 · Un tercer decimal solo deja el botón gris, sin decir por qué**,
  en siete lugares (filas de Gastos, verificación, diálogos de servicio,
  cargo, regla y "crear gasto"). Lo introduje al rechazar tres decimales
  (WEB-22); la importación CSV sí lo explica.
- **W-UI-42 ·** Los diálogos de cargo y de resumen, y las filas de Gastos,
  marcan la fecha inválida en rojo pero no dicen qué pasa; el de servicio sí.
- **W-UI-43 ·** Un ejemplo con coma decimal (`1514,50`) en una app que usa
  punto.
- **W-UI-44 ·** Los botones VISA/Mastercard del panel de Tarjetas se anuncian
  como "visa" / "mastercard" en minúscula a un lector de pantalla.
- **I-UI-41 ·** El widget circular de la pantalla bloqueada, pasado del
  presupuesto, dice `$-12`; el resto de la app dice `-$12`.
- **I-UI-42 ·** Los avisos de vencimiento de la firma salen siempre en
  español (se programan antes de conocer el idioma).
- **I-UI-43 ·** Dos frases en inglés llegan a la alerta de lectura.
- **I-UI-44 · El chip "Recurrentes · N" no distingue "te aviso" de "te
  pregunto".** Mirado: aparece igual cuando la regla ya cargó el gasto sola
  que cuando necesita un monto. Es una pregunta de diseño.

---

## 6. Orden sugerido

**Tanda 1 — ya** (v1.20.3): WEB-41 con su E2E (WEB-51), WEB-42, y de paso
WEB-45, WEB-46, W-UI-41 y W-UI-42, que son el mismo campo.

**Tanda 2 — compras duplicadas o cargos mal reabiertos** (v1.20.4):
IOS-41, IOS-42, WEB-43 + IOS-43, WEB-44, IOS-45. Reproducir cada uno antes.

**Tanda 3 — el resto de los bugs:** IOS-44, IOS-46, IOS-47, IOS-48,
INF-41, INF-42, INF-43, INF-52, OPS-11.

**Tanda 4 — limpieza y documentación:** lo de la sección 4 y la 5 restante.

## 7. Lo que tiene que decidir Cristian

1. **Qué tandas se hacen.** Recomiendo la 1 enseguida.
2. **INF-45 / INF-46:** ¿se cierran esas dos puertas en las reglas, o se deja
   y se ablanda lo que promete el esquema?
3. **IOS-42:** ¿está bien que un cargo que llega por notificación espere unos
   minutos antes de que una regla lo cargue sola?
4. **I-UI-44:** ¿el chip de recurrentes aparece también cuando solo informa,
   o únicamente cuando hay algo que responder?
5. **OPS-12:** ¿apago del todo las actualizaciones automáticas de Dependabot
   (quedan las alertas) para que no fallen en la lista de corridas?

## 8. Qué se hizo (29/12/2026)

Cristian, 29/12/2026: «hace las 4 tandas», con estas respuestas a la sección
7: las dos puertas de las reglas, «cerralas»; la espera de IOS-42, sí; el chip
solo cuando hay algo que responder, sí; apagar las actualizaciones de
Dependabot, sí.

"Con test" quiere decir que el test se vio fallar con el error puesto de nuevo
donde se indica.

| Tanda | Versión | Puntos |
|---|---|---|
| 1 | v1.20.3 | WEB-41 (E2E nuevo; visto fallar con el comportamiento viejo), WEB-42, WEB-45, WEB-46, W-UI-41, W-UI-42. `DateInput` ahora tiene un contrato: una sola llamada por evento |
| 2 | v1.20.4 + reglas | IOS-42 (espera de 120 s, vectores `held`, las dos plataformas), IOS-41, WEB-43 / IOS-43 (`reopensCharge`, vectores), WEB-44, IOS-45, I-UI-44, IOS-50, INF-45 (test de reglas; visto fallar) |
| 3 | v1.20.5 + reglas + ingesta | INF-41 (`bothSources`: vectores, ingesta, iOS, rama de reglas con test, esquema), INF-42 / INF-43 / INF-52 (módulo con tests), IOS-44, IOS-46, IOS-47, IOS-48 (vectores de selección de período), OPS-11, OPS-12 |
| 4 | v1.20.6 + reglas + ingesta | INF-44, INF-47, INF-48, INF-49, INF-50 (`build-icon.py --check` en `test:scripts`; visto fallar con un dibujo cambiado), INF-51, INF-53, INF-54, INF-55, WEB-47, WEB-49, WEB-50, W-UI-43, W-UI-44, IOS-49, IOS-51, IOS-52, IOS-53, I-UI-41, I-UI-42, I-UI-43 |

**No se hizo:**

- **INF-46** (crear un período viejo): no se puede cerrar con una valla de
  fecha. Al volver después de semanas, la app crea de una vez todos los
  períodos intermedios, que son viejos por definición, y la valla rompería
  justo esa cadena. Quedó dicho en las reglas. INF-45 sí se cerró.
- **WEB-48** (cebar el total de un período pasado desde una lectura parcial
  de la caché): pide que los listeners de la web expongan si el dato vino de
  la caché, que hoy no lo hacen. El efecto es una barra baja hasta 60 s.

**Alertas de Dependabot:** `vite`, `semver` 6 y `hono` volvieron a versiones
corregidas; `zod` (llega con clasp) y `unzipper` se descartaron con el motivo
anotado en `pnpm-workspace.yaml`. Las actualizaciones automáticas quedaron
apagadas; las alertas siguen llegando.

**No verificado en un dispositivo real:** IOS-41, IOS-42, IOS-44, IOS-45,
IOS-46, IOS-47, IOS-48 e IOS-53 dependen de un cambio de período, de tiempos
entre dos automatizaciones o de una lectura rechazada, que el simulador no
provoca. La lógica que se pudo sacar a `Core` tiene test o vector; el resto
compila. INF-41 no se probó contra el mail real del banco, que hoy no llega.
