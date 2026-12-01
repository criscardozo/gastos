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
| 4. Bugs y mejoras de web (código) | PENDIENTE — revisión en curso |
| 5. Reglas, ingesta, scripts y CI | PENDIENTE — revisión en curso |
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
