# Excel

Está en **Inicio → Excel**. Si usas PIN, solo entra el dueño, porque aquí están los costos y los teléfonos de los clientes.

## Exportar

1. Elige qué quieres: **Ventas**, **Compras y gastos**, **Productos** o **Clientes**.
2. En las dos primeras, elige también las fechas.
3. Toca **Guardar archivo**. En Android también puedes tocar **Compartir**, por ejemplo para mandarlo al contador.

| Archivo | Qué trae |
|---|---|
| Ventas | Cada venta, los productos vendidos, los pagos y las devoluciones, en cuatro hojas |
| Compras y gastos | Cada compra y gasto con lo que se debe, los productos comprados y los pagos, en tres hojas |
| Productos | Precio, costo, existencias, mínimo y valor al costo. Las presentaciones van en otra hoja |
| Clientes | Nombre, teléfono, notas, cuántas compras y cuánto |

Las cantidades son números, así que puedes sumarlas. Junto a cada una está su moneda: **no sumes monedas distintas**. Las ventas canceladas aparecen con **Sí** en su columna, para que no las cuentes.

El archivo es una lista de lo que registraste. No es una declaración de impuestos ni una factura.

## Importar productos

Sirve para empezar con muchos productos o para cambiar muchos precios de una vez.

1. Toca **Guardar plantilla** y ábrela en Excel. La hoja **Ayuda** explica cada columna.
2. Escribe un producto en cada fila. Solo hacen falta el **nombre** y el **precio**.
3. Guarda el archivo, vuelve a CruzVenta y toca **Elegir archivo**.
4. Revisa el resumen: cuántos productos son nuevos, cuáles cambian de precio y qué filas tienen problemas.
5. Toca **Guardar**. Hasta ese momento no cambia nada.

Antes de guardar, CruzVenta hace una copia de seguridad. Si algo no quedó como querías, recupérala en **Ajustes**: se llama **Antes de importar productos**. Recuperarla también quita las ventas hechas después, así que revisa la importación antes de seguir vendiendo.

### Cómo sabe si un producto ya existe

Lo busca por el código y, si la fila no tiene, por el nombre. Si lo encuentra, lo actualiza; si no, lo crea.

- **Una celda vacía no cambia nada.**
- **Nunca se quita un producto**, aunque no esté en el archivo.
- **Las existencias** solo se usan en productos que todavía no las llevan. Para corregir las demás, usa **Contar** en [Inventario](inventario.md).
- Las fotos y las presentaciones no se importan.

### Cambiar muchos precios

1. Exporta **Productos**.
2. Cambia los precios en Excel y guarda el archivo.
3. Impórtalo. Verás cada precio de antes y el nuevo.

### Si una fila tiene un problema

El resumen dice el número de la fila y qué corregir. Puedes guardar las demás y volver a importar el archivo corregido: las que ya están iguales no cambian.

- **El precio no está claro:** escribe solo el número, como 25.50, sin el símbolo de la moneda.
- **Ese impuesto no está en Ajustes:** agrégalo primero en Ajustes, con el mismo nombre.
- **El código ya está en la fila…:** dos filas tienen el mismo código.

El archivo debe ser **.xlsx**. Si el tuyo es .xls o .csv, ábrelo en Excel y usa **Guardar como** para cambiarlo a .xlsx. Caben hasta 10 000 productos.

Si un código largo aparece en Excel como 7.5E+12, pon esa columna como **Texto** antes de escribir. En la plantilla ya está así.
