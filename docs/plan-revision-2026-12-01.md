# Revisión del proyecto — 1/12/2026

Pedido de Cristian: análisis profundo de iOS, web y el resto, con mejoras, bugs
y mejoras de UI. Según `docs/reglas/codigo.md`, esto es **solo el plan**: nada
de lo que está acá se arregló todavía. Cristian decide qué se hace.

Estado del documento: completo. Las seis partes están hechas. **Lo que se
hizo con cada punto está en la sección 7, al final** (2/12/2026: Cristian pidió
hacer todo).

| Parte | Estado |
|---|---|
| 1. UI web | hecha |
| 2. UI iOS | hecha |
| 3. Bugs y mejoras de iOS (código) | hecha |
| 4. Bugs y mejoras de web (código) | hecha |
| 5. Reglas, ingesta, scripts y CI | hecha |
| 6. Orden sugerido | hecha |

Cómo se hizo: capturas de cada pantalla con los emuladores y el seed
(`~/.cache/gastos-ux/`), y lectura del código. Lo que no se pudo verificar se
dice en cada punto.

## 1. UI web (escritorio)

La versión de teléfono de la web está deprecada y no se revisó.

### W-UI-1 · Servicios y Tarjetas usan la mitad de la pantalla

Inicio, Gastos y Datos ocupan todo el ancho. Servicios y Tarjetas se quedan en
una columna de ~660 px pegada a la izquierda, y en un monitor de 1440 px queda
la mitad derecha vacía. Se nota al pasar de una pantalla a otra.

Propuesta: en Tarjetas, dos columnas — el resumen actual a la izquierda y los
cargos del banco a la derecha. En Servicios, las dos tarjetas de totales arriba
a todo el ancho y la lista en dos columnas, o el "Pagado el mes pasado" al
costado.

### W-UI-2 · El importe en pesos de Tarjetas no tiene separador de miles

En el resumen se lee `$ 431989.84 ARS`. Todo lo demás en la app formatea la
plata; este número no. Debería leerse `$ 431.989,84` (formato argentino, que es
el del resumen de BBVA).

### W-UI-3 · El panel de cargos del banco dice que "llegan por email"

En Gastos: "Llegan por email y se comparan con los gastos del período…". Desde
octubre la mayoría entra por la notificación de BBVA. El texto quedó viejo.

### W-UI-4 · Los cargos del banco en Gastos: cuatro controles por fila

Cada fila tiene un desplegable, "Asignar", "Crear gasto" y "Descartar". Con
cinco cargos son veinte controles. Las filas sin candidato muestran un
"Asignar" deshabilitado que no aporta. Propuesta: cuando no hay candidato,
mostrar solo "Crear gasto" y "Descartar", y el desplegable recién al tocar
"Elegir gasto".

### W-UI-5 · Inicio: la tarjeta "Por categoría" queda casi vacía

Con pocas categorías, la tarjeta tiene el mismo alto que la de Tendencia y es
casi toda blanca. Propuesta: que crezca con su contenido, o sumar ahí el
desglose por persona, que hoy no está en Inicio.

### W-UI-6 · Los desplegables nativos desentonan

Categoría (formulario de Gastos) y el selector de gasto del panel del banco son
`<select>` del navegador, con otra tipografía y otro borde que el resto. El
filtro de categorías de Datos ya es propio; se puede reusar ese patrón.

### W-UI-7 · Estadísticas repite "🇦🇺 AUD" al lado de cada importe

En una sola pantalla aparece más de quince veces. La app es de una sola moneda
(el USD del banco es la única excepción y ya se distingue con `US$`). Propuesta:
sacar la etiqueta AUD de los importes y dejarla solo donde conviven las dos
monedas (Servicios, Tarjetas, "Confirmado por el banco").

### W-UI-8 · Estadísticas y Datos hablan de rangos distintos

Datos ahora ofrece "Ciclo actual / Ciclo anterior" (entre una vez que hicieron
las cuentas y la siguiente). Estadísticas sigue con "Período actual / Este mes /
90 días / 6 meses / Anual". Si el ciclo es la unidad con la que miran los
números, falta en Estadísticas. **A decidir por Cristian:** ¿se suma "Ciclo
actual" a Estadísticas, o son dos miradas distintas a propósito?

### W-UI-9 · Estadísticas: "Por día de la semana" con seis filas en $0.00

Con pocos datos, la tarjeta es una lista de ceros. Propuesta: barras verticales
compactas (siete columnas) en vez de siete filas, que además deja ver la forma
de la semana de un vistazo.

### W-UI-10 · Ajustes también queda en media pantalla

Mismo caso que W-UI-1: columna de ~660 px. Propuesta: dos columnas — presupuesto,
idioma y tema a la izquierda; categorías a la derecha.

### Lo que está bien y no tocaría

- El modo oscuro de Gastos, Inicio y Tarjetas se ve cuidado: contraste correcto
  y los mismos pesos que en claro.
- Datos, después de los cambios de esta semana (ciclos, filtro afuera de la
  tabla, fechas día/mes/año), quedó consistente.
- La barra lateral y los encabezados de página son uniformes.

No se miró: los diálogos de edición uno por uno, los estados de error, ni el
ancho intermedio entre `lg` y 1440 px.

## 2. UI iOS

Capturas en el simulador (iPhone 18 Pro) con el seed: Resumen, Gastos,
Tarjetas, Ajustes, Servicios, Períodos anteriores y Registro de Atajos, en
claro, y Gastos y Tarjetas en oscuro.

### I-UI-1 · Hay dos "Períodos anteriores" distintos

Resumen → Períodos anteriores (nuevo, v1.15.0) muestra cada período con lo que
sobró o faltó y, al tocarlo, lo abre en Resumen. Ajustes → Registro → Períodos
anteriores es la lista vieja: mismo nombre, sin el sobrante y sin poder tocar
nada. Propuesta: sacar la de Ajustes (la de Resumen la reemplaza), o que la fila
de Ajustes abra la pantalla nueva.

### I-UI-2 · Resumen: "Servicios" aparece dos veces, una arriba de la otra

La fila de la categoría Servicios ("Por categoría") y el botón nuevo
"Servicios" quedan a pocos centímetros, con el mismo texto y hacen cosas
distintas. Propuesta: que el botón diga "Servicios del mes" (o "Ver servicios")
y agregar un título de sección ("Más") arriba de los dos botones para separarlos
de las categorías.

### I-UI-3 · Resumen: "Nuevo gasto" tapa el último botón hasta que se scrollea

Con pocas categorías, el botón flotante queda encima de la fila "Servicios". Al
final del scroll se libera, pero en reposo se ve cortado. Propuesta: dejar más
margen inferior en Resumen, del alto del botón.

### I-UI-4 · Gastos: el gasto que se cargó solo ocupa cuatro renglones

Una fila con gasto estimado apila `$8.00`, `US$ 5.20`, "estimado" y una flecha
de deshacer chiquita. Queda más alta que las demás y la flecha es un blanco de
toque muy chico (menos de los 44 pt que pide Apple). Propuesta: "estimado" en
la misma línea que el USD, y deshacer como acción al deslizar o dentro del
detalle.

### I-UI-5 · Tarjetas: "Agregar" parece roto

En cada cargo del banco hay que tocar primero Visa o Mastercard y después
"Agregar", que arranca gris. No hay nada que diga "elegí la tarjeta". Propuesta:
que tocar la tarjeta lo agregue directamente (un toque en vez de dos) y sacar
el botón "Agregar".

### I-UI-6 · Tarjetas: el importe en pesos sin separador de miles

Igual que W-UI-2: `$ 431989.84 ARS`. Se arregla en los dos lados a la vez.

### Lo que está bien y no tocaría

- El modo oscuro de Gastos y Tarjetas.
- Ajustes: secciones claras, textos de ayuda cortos.
- Períodos anteriores y Registro de Atajos, las dos pantallas nuevas.
- La barra de cuatro pestañas respira mejor que la de cinco.

No se miró: los tamaños de texto de accesibilidad (Dynamic Type) en las
pantallas nuevas, la hoja de "Nuevo gasto", el widget ni el reloj.

## 3. Bugs y mejoras de iOS (código)

Detalle completo, en inglés, con archivo y línea:
[`revision-2026-12-01-ios.md`](revision-2026-12-01-ios.md). Lo revisó un agente
leyendo el código, sin compilar ni correr nada. Yo confirmé IOS-1 leyendo el
código, pero no lo pude reproducir en el simulador (dejó de aceptar toques). El
resto está **reportado, no verificado por mí**.

### Importancia alta

**IOS-1 · Tarjetas deja de actualizarse después de salir de la pestaña y
volver.** Al salir, la pantalla corta sus dos escuchas de Firestore pero
conserva los resúmenes en memoria. Al volver, como los resúmenes "ya están",
no vuelve a escuchar los cargos (`CardsView.swift:502-507` y `:511-518`). La
lista queda con datos viejos:
- Tocar el tilde de "comprobado" escribe, pero la pantalla no cambia; un
  segundo toque lo vuelve a desmarcar.
- Un cargo agregado desde la bandeja no aparece en la lista.

Se arregla reiniciando la escucha de cargos cada vez que arranca la pantalla.

### Importancia media

**IOS-2 · Deshacer una verificación automática equivocada pierde el cargo del
banco.** Sacar la verificación (o editar el importe) solo escribe el gasto. El
cargo queda marcado como asignado, no aparece en ninguna lista y se borra a las
48 h. Nada vuelve a dejarlo pendiente. Importa más ahora que la app verifica
sola (v1.13.0).

**IOS-3 · Muchas lecturas de Firestore por cada compra.** Las dos acciones de
Atajos y la actualización en segundo plano leen del servidor semanas de gastos
en cada corrida (120 + 45 + 45 días por compra). El agente estima unas 1.250
lecturas por compra con 6 gastos por día; no se midió en producción. La cuota
gratuita es de 50.000 lecturas por día, así que hoy entra, pero es lo primero
que crece. Propuesta: leer de la caché local y pedir al servidor solo lo nuevo.

**IOS-4 · La actualización en segundo plano puede pasarse de su tiempo** sin
avisarle a iOS que terminó, porque espera una escritura sin límite. iOS
penaliza eso dándole menos turnos a la app, y de esos turnos dependen las
notificaciones locales.

**IOS-5 · "Cargo del banco" todavía puede cargar avisos que no son compras.**
El filtro de hoy (v1.15.1) rechaza por una lista de verbos de plata que entra.
Una transferencia enviada, un reintegro o una compra rechazada en USD se
guardarían igual como cargo sin comercio, y la verificación automática podría
usarlos. Propuesta: invertir la regla — cargar solo lo que tiene forma de
compra ("a COMERCIO, con tu tarjeta *1234") y registrar el resto en el Registro
de Atajos sin cargarlo.

### Importancia baja

- **IOS-6 · Pasar un cargo del banco a Tarjetas borra el cargo.** Si el email
  de la misma compra todavía no se leyó, lo vuelve a cargar. Es el mismo
  problema que se resolvió para los gastos con `assignedAt`; el camino de
  Tarjetas no se cambió. La web hace lo mismo.
- **IOS-7 · `gastos://cargos` y tocar un aviso de cargo pueden dejar de abrir
  la sección del banco** después de un arranque en frío.
- **IOS-8 · Un toque en una notificación que abre la app puede perderse** si
  llega antes de que la app termine de arrancar. Sin confirmar.
- **IOS-9 · Si la escucha de gastos da error, el widget y el reloj muestran
  "queda todo el presupuesto"**, y no se reconecta hasta reiniciar la app o
  cambiar de período.

### Mejoras (no son bugs)

1. Una sola pantalla de períodos anteriores (es I-UI-1).
2. `-gd-tab` ya no llega a Servicios ni a Períodos anteriores, así que no se
   pueden fotografiar en tamaños de texto de accesibilidad.
3. Comentarios viejos en `RootView.swift` (hablan de un menú "Más" y de cinco
   pestañas) y en `FirestoreService.swift`.
4. La tasa aprendida se recalcula por cada cargo pendiente en cada dibujado;
   calcularla una vez.
5. Tests para el pegamento de la verificación automática (`AutoMatch`), que hoy
   solo tiene cubierta la parte pura.
6. El widget sigue mostrando el período viejo después de que termina.
7. La corrida de reglas espera al servidor con la app abierta; sin señal, el
   informe no aparece.
8. La cola del reloj sobrevive al cierre de sesión: gastos encolados con una
   cuenta se cargarían en el hogar de la siguiente.

## 4. Bugs y mejoras de web (código)

Detalle completo, en inglés, con archivo y línea:
[`revision-2026-12-01-web.md`](revision-2026-12-01-web.md). Lo revisó un agente
leyendo el código, sin navegador. Yo reproduje WEB-4; el resto está
**reportado, no verificado por mí**.

### Importancia media

**WEB-1 · Guardar una regla recurrente carga como gasto cargos de la tarjeta de
crédito.** Al guardar una regla desde Gastos o desde Ajustes, se cargan todos
los cargos pendientes que coinciden, incluidos los de la tarjeta de crédito.
Ese cargo descuenta del presupuesto del período y desaparece de la bandeja de
Tarjetas. El arreglo de la revisión de octubre (A1) cubrió solo la corrida
automática; iOS filtra en los dos caminos (`gastos/page.tsx:185,868`,
`recurring-rules-card.tsx:88`).

**WEB-2 · Un gasto puede quedar fechado un día antes.** En la fila de alta de
Gastos, la primera tecla guarda la fecha de hoy en el formulario. Si la pestaña
queda abierta hasta el otro día, los gastos nuevos se cargan con la fecha
vieja, a veces en el período anterior.

**WEB-3 · Una lectura que falla se muestra como "no hay nada".** Solo Gastos
distingue "falló" de "vacío". En Inicio, una lectura fallida muestra todo el
presupuesto sin gastar. En Tarjetas muestra "Abrir el primer resumen", y ese
botón crea un resumen nuevo. Servicios y la corrida de reglas también tratan el
fallo como ausencia de datos.

**WEB-4 · El campo de fecha nuevo (v1.15.3, de hoy) falla al corregir.**
Reproducido:
- Corregir un dígito del medio reacomoda toda la fecha: insertar un "1" en
  `30/12/2026` da `31/01/2202`.
- No se puede escribir el día o el mes con un solo dígito: `3/1/2027` queda
  `31/20/27`. Hay que escribir `03/01/2027`.
- Borrar una barra del medio no hace nada.
- El texto de ayuda dice "DD/MM/AAAA" también con la app en inglés.

Escribir la fecha completa de corrido y usar el calendario sí funcionan.
Propuesta: tres segmentos (día, mes, año) en vez de una máscara sobre el texto
completo, o aceptar el texto libre y validar al salir del campo. Va primero en
la lista porque es de uso diario.

**WEB-5 · La corrida de reglas puede arrancar antes de tener la tasa.** Si la
tasa aprendida todavía no cargó, pide a mano importes que podría haber
estimado.

### Importancia baja

- **WEB-6 · Los cargos de los últimos días de un período se quedan sin
  sugerencia** cuando arranca el siguiente. iOS tiene el mismo hueco. La web ya
  carga los 45 días de gastos que lo resolverían.
- **WEB-7 · Si falla la exportación a PDF, no se muestra nada.**
- **WEB-8 · Un rango personalizado con "Desde" posterior a "Hasta"** dice "No
  hay gastos en este rango" en vez de avisar que el rango está al revés.

### Revisado y sin problemas

La ventana de 45 días de la tasa, el código que empareja un cargo con un gasto,
los ciclos de Datos y los pines de seguridad de `pnpm-workspace.yaml`.

No se revisó, o solo por arriba: categorías, la bandeja de tarjetas y varios
diálogos, el onboarding, la mayor parte de Ajustes y los renderizadores de
exportación.

## 5. Reglas, ingesta, scripts y CI

Detalle completo, en inglés, con archivo y línea de cada punto:
[`revision-2026-12-01-infra.md`](revision-2026-12-01-infra.md). Lo revisó un
agente leyendo el código; yo verifiqué a mano los puntos INF-1 e INF-4. El resto
está **reportado, no verificado por mí** — antes de arreglar cada uno hay que
reproducirlo.

**Lo bueno primero:** no apareció nada grave. Ningún camino deja que alguien
que no es del hogar lea o escriba sus datos, y todas las escrituras de las dos
apps pasan por las reglas tal como están.

### Importancia media

**INF-1 · La URL de "Traer" está publicada y cualquiera puede gastar la cuota.**
La dirección del Apps Script que usa el botón "Traer" está en
`apps/ios/project.yml`, en un repo público. Cada llamada anónima cuesta un
intercambio de token y una lectura de Firestore, así que un bucle simple puede
agotar la cuota gratuita del día. Verificado: la URL está ahí. Propuesta: que
el script exija un secreto compartido (que viaje fuera del repo), o limitar a
una ejecución cada N minutos del lado del script.

**INF-2 · Un cargo viejo puede volver como pendiente.** Las apps borran los
cargos a las 48 h, pero la ingesta puede volver a cargar emails de hasta 7 días
atrás. Si se pierde la lista de "ya vistos" del script, o después de una caída
del parser, cargos ya resueltos reaparecen como pendientes. Propuesta: alinear
los dos plazos (que la ingesta no mire más atrás que lo que las apps conservan,
o conservar 7 días).

**INF-3 · Una compra puede llegar como dos cargos cerca de medianoche.** El
email y la notificación de BBVA arman el id del cargo con la fecha. Si una
compra cae cerca de medianoche, o el atajo corre tarde, cada camino puede
calcular un día distinto y la misma compra entra dos veces. Propuesta: que la
ingesta lea la zona horaria del hogar (hoy es una propiedad cargada a mano en
el script) y, al cargar, buscar el mismo monto y tarjeta en el día vecino.

**INF-4 · El script nuevo de `upd` tiene dos fallas** (es mío, del 30/11):
- Busca la palabra "available" para saber si el iPhone está conectado, y eso
  también coincide con "unavailable". Con el teléfono lejos, cada `upd` lanza
  igual una compilación de varios minutos que falla. Verificado.
- Si la instalación en segundo plano muere (apagado, cierre de sesión), el
  candado queda puesto y todos los `upd` siguientes dicen "ya hay una instalación
  corriendo" sin hacer nada. La firma vencería a los 7 días sin aviso.

  Propuesta: comparar el estado exacto, y guardar el PID en el candado para
  descartarlo si ese proceso ya no existe. Es chico y conviene hacerlo primero.

### Importancia baja

- **INF-5 · Un cargo "asignado" se puede volver a pendiente** borrando las dos
  marcas (`assignedAt` y `dismissedAt`) en una sola escritura. El test de reglas
  solo prueba borrar una. Solo lo puede hacer un miembro del hogar.
- **INF-6 · Estirar o extender un período no tiene límite de tiempo**, a
  diferencia de "empezar antes". Un cliente con un bug podría superponer
  períodos viejos ya cerrados.
- **INF-7 · Cualquier cuenta de Google puede crear hogares e invitaciones sin
  límite.** No expone datos, pero puede agotar la cuota gratuita.
- **INF-8 · `restore --production` no exige un backup reciente**, y
  `check-periods --fix` sí.
- **INF-9 · Lógica duplicada sin vectores compartidos:** resúmenes de tarjeta,
  impuestos de tarjeta, elección de la tasa USD→ARS, la bandeja de cargos del
  banco y el parseo de montos en USD. La elección de tasa no tiene ningún test
  en Swift. Hoy las dos versiones coinciden, pero nada lo garantiza
  (`docs/reglas/codigo.md` pide vectores para esto).
- **INF-10 · Comentarios viejos** en la cabecera de `firestore.rules` y de
  `Code.gs`: describen los cargos del banco como eran antes del 26/10.

### Mejoras (no son bugs)

1. Que el script de ingesta publique su versión en el latido
   (`ingestStatus/latest`). Hoy se pega a mano en Apps Script y nada dice qué
   versión está corriendo de verdad.
2. Tests para la corrida principal de la ingesta; hoy solo está cubierta la
   lectura del correo.
3. Que "Traer" diga "ya se está trayendo" cuando otra corrida tiene el candado,
   en vez de responder que corrió.
4. Que el test de reglas recorra `shared/bank-charge-id-vectors.json` en vez de
   un solo id escrito a mano.
5. Que el chequeo de deriva de reglas compare también los índices.
6. En `ci.yml`: declarar `permissions: contents: read` y fijar las acciones de
   terceros por SHA. Repo público, así que importa.

No se revisó: no se corrió ningún test, y no se pudo comprobar que el script
pegado en Apps Script coincida con el del repo.

## 6. Orden sugerido

Cristian decide. Esta es mi propuesta, de lo más urgente a lo que puede esperar.

**Tanda 1 — arreglos chicos de cosas que rompí esta semana**

| Punto | Qué | Por qué primero |
|---|---|---|
| WEB-4 | Campo de fecha: corregir dígitos y aceptar un solo dígito | De uso diario, publicado hoy |
| INF-4 | Script de `upd`: detección del teléfono y candado | Si falla, la firma vence sin aviso |

**Tanda 2 — bugs que tocan plata o datos**

| Punto | Qué |
|---|---|
| IOS-1 | Tarjetas no se actualiza al volver a la pestaña |
| WEB-1 | Una regla carga como gasto cargos de la tarjeta de crédito |
| IOS-2 | Deshacer una verificación pierde el cargo del banco |
| WEB-3 | Lecturas fallidas mostradas como "vacío" (sobre todo Tarjetas) |
| WEB-2 | Gasto fechado un día antes con la pestaña abierta |
| IOS-5 | "Cargo del banco": cargar solo lo que tiene forma de compra |

**Tanda 3 — robustez de la ingesta y de la cuota gratuita**

INF-1 (URL de "Traer" pública), INF-2 e INF-3 (cargos que vuelven o se
duplican), IOS-6 (mismo problema en Tarjetas), IOS-3 (lecturas por compra),
IOS-4 (tiempo en segundo plano).

**Tanda 4 — UI**

- Rápidos: W-UI-2 / I-UI-6 (separador de miles), W-UI-3 (texto "por email"),
  I-UI-1 (una sola pantalla de períodos), I-UI-2 (nombre del botón Servicios),
  I-UI-3 (margen del botón flotante), W-UI-7 (sacar "AUD" repetido).
- Con diseño de por medio: W-UI-1 / W-UI-10 (dos columnas en Servicios,
  Tarjetas y Ajustes), W-UI-4 (panel de cargos del banco), I-UI-4 (fila del
  gasto estimado), I-UI-5 (agregar a Tarjetas con un toque), W-UI-9.
- A decidir antes: W-UI-8 (¿"Ciclo actual" en Estadísticas?).

**Tanda 5 — el resto**

Los puntos de importancia baja (INF-5 a INF-10, WEB-5 a WEB-8, IOS-7 a IOS-9)
y las listas de mejoras. INF-9 (vectores compartidos que faltan) conviene
hacerlo antes de tocar la lógica de Tarjetas.

## Qué no se revisó

- Nada de lo de las partes 3, 4 y 5 se ejecutó: salió de leer el código. Antes
  de arreglar cada punto hay que reproducirlo.
- Web: categorías, varios diálogos, onboarding, casi todo Ajustes y los
  exportadores. La versión de teléfono (deprecada) quedó afuera a propósito.
- iOS: tamaños de texto de accesibilidad en las pantallas nuevas, la hoja de
  "Nuevo gasto", el widget y el reloj en pantalla.
- Que el script pegado en Apps Script sea el mismo que el del repo.

## 7. Qué se hizo (2/12/2026)

Cristian, 2/12/2026: «arranca con todo, hace todo». Cada punto con su estado.
"Hecho" quiere decir con test (y el test visto fallar con el bug puesto de
nuevo) o, si es visual, mirado en captura.

| Punto | Estado | Dónde / cómo se verificó |
|---|---|---|
| WEB-4 | Hecho, v1.15.4 | E2E "a date field takes a one-digit day…", falla con el campo viejo |
| INF-4 | Hecho, v1.15.4 | Probado en /tmp con xcrun/pnpm falsos: unavailable, en curso, candado viejo |
| IOS-1 | Hecho, v1.16.0 | Leído en el código; sin test (CardsStore vive en la vista) |
| IOS-2 | Hecho, v1.16.0 | Vectores compartidos `bank-charge-reopen-vectors.json` (Swift y TS); E2E web "a bank charge is matched…", falla sin el arreglo |
| IOS-3 | Hecho, v1.16.0 | Wallet + BBVA en el simulador: se verificó sola leyendo de la caché |
| IOS-4 | Hecho, v1.16.0 | Compila; el vencimiento en segundo plano no se puede provocar a mano |
| IOS-5 | Hecho, v1.16.0 | Test con tres textos que no son compra; falla sin el filtro |
| IOS-6 | Hecho, v1.16.0 (iOS y web) | La regla ya aceptaba el sello; sin test propio |
| IOS-7, IOS-8, IOS-9 | Hechos | Compilan; no se pueden provocar en el simulador |
| WEB-1, WEB-2, WEB-3 | Hechos, v1.16.0 | Tres E2E nuevos, cada uno visto fallar con el bug |
| WEB-5, WEB-6, WEB-7, WEB-8 | Hechos | WEB-8 con E2E; los otros tres compilan y pasan la suite |
| INF-1 | Hecho, v1.16.0 | Freno de 30 s en el ping, con tests. **Hay que pegar Code.gs y ping.js en Apps Script** |
| INF-2 | Hecho, v1.16.0 | No se carga un email de más de 36 h; tests. Mismo pegado |
| INF-3 | Hecho, v1.16.0 | Vectores "neighbours" que corren la ingesta y iOS. Mismo pegado |
| INF-5 | Era intencional | Borrar las dos marcas es "quitar la verificación" (IOS-2). Documentado en las reglas y con test |
| INF-6 | Hecho | Las reglas solo dejan estirar o extender un período reciente; test que falla sin el límite. **Reglas desplegadas** |
| INF-7 | No se hace | Riesgo aceptado: un miembro puede escribir sin límite en su propio hogar igual, así que topear hogares no cambia nada. Lo que lo cerraría es Firebase App Check (gratis), que es un proyecto aparte |
| INF-8 | Hecho | `restore --production` exige un backup de producción de menos de una hora; test |
| INF-9 | Hecho, v1.17.0 | Cinco archivos nuevos de vectores (resúmenes, impuestos, tasa ARS, bandeja, montos USD), corridos por Swift y TypeScript (y la ingesta para los montos). Aparecieron dos diferencias y se alinearon: el punto final después del monto (la ingesta ahora lo saca, como iOS) y el código HTTP de la cotización (iOS acepta cualquier 2xx, como la web) |
| INF-10 | Hecho | Comentarios de cabecera de Code.gs y firestore.rules |
| Mejoras infra | 1 (versión en el latido), 4 (reglas recorren los vectores de id), 6 (CI: token de solo lectura y acciones fijadas por commit) hechas. 2 (tests de la corrida de ingesta) y 5 (deriva de índices) quedan. 3 descartada: las apps no leen la respuesta del ping |
| Mejoras iOS | 1, 2 (`-gd-tab services/pastPeriods`), 3, 4 (tasa una vez), 6 (widget con período terminado), 8 (cola del reloj al cerrar sesión) hechas. 5 (tests de AutoMatch) queda: AutoMatch vive en App, fuera del target de tests. 7 (corrida de reglas esperando al servidor) queda |
| I-UI-1, I-UI-2, I-UI-4 | Hechos | Capturas en el simulador |
| I-UI-3 | No era un bug | El botón flotante reserva su espacio al final del scroll; en reposo tapa lo que está debajo, como en cualquier pantalla con botón flotante |
| I-UI-5 | Hecho a medias, a propósito | "Elegí la tarjeta" en vez de "Agregar" gris. NO un toque directo: agregar a Tarjetas saca el cargo de la lista del banco, y un toque sin querer no debería hacerlo |
| W-UI-2 / I-UI-6 | Descartado | Sin separador de miles fue decisión de Cristian del 2/10/2026 (`MoneyFormatter.swift`, `lib/money.ts`) |
| W-UI-1, W-UI-10 | Hecho, v1.17.0 | Servicios, Tarjetas y Ajustes en dos columnas desde 1280 px; capturas a 1440 y 1024, claro y oscuro |
| W-UI-3, W-UI-4 | Hecho, v1.17.0 | Texto del panel del banco; filas sin candidato con solo "Elegir gasto", "Crear gasto" y "Descartar" |
| W-UI-5, W-UI-6 | Hecho, v1.17.0 | Tarjeta de categorías a su altura; los desplegables con el estilo de los campos de la app |
| W-UI-7, W-UI-9 | Hecho, v1.17.0 | Estadísticas sin "AUD" repetido; la semana en siete barras |
| W-UI-8 | Hecho, v1.18.0 | Cristian, 2/12: sí. "Ciclo actual" en Estadísticas, con la misma regla que Datos; E2E |
