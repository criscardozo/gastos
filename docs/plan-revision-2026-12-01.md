# Revisión del proyecto — 1/12/2026

Pedido de Cristian: análisis profundo de iOS, web y el resto, con mejoras, bugs
y mejoras de UI. Según `docs/reglas/codigo.md`, esto es **solo el plan**: nada
de lo que está acá se arregló todavía. Cristian decide qué se hace.

Estado del documento: se escribe por partes, y cada parte se commitea al
terminarla. Una sección que dice **PENDIENTE** todavía no se revisó.

| Parte | Estado |
|---|---|
| 1. UI web | hecha |
| 2. UI iOS | hecha |
| 3. Bugs y mejoras de iOS (código) | PENDIENTE — revisión en curso |
| 4. Bugs y mejoras de web (código) | hecha |
| 5. Reglas, ingesta, scripts y CI | hecha |
| 6. Orden sugerido | PENDIENTE |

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
