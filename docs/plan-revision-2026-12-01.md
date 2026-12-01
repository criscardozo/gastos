# Revisión del proyecto — 1/12/2026

Pedido de Cristian: análisis profundo de iOS, web y el resto, con mejoras, bugs
y mejoras de UI. Según `docs/reglas/codigo.md`, esto es **solo el plan**: nada
de lo que está acá se arregló todavía. Cristian decide qué se hace.

Estado del documento: se escribe por partes, y cada parte se commitea al
terminarla. Una sección que dice **PENDIENTE** todavía no se revisó.

| Parte | Estado |
|---|---|
| 1. UI web | hecha (capturas en claro; oscuro parcial) |
| 2. UI iOS | PENDIENTE |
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
