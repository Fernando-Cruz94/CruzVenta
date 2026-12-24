# CruzVenta — Visión de la versión 1.0

> Este documento describe **qué será la 1.0**. Lo demás está en [`Ideas-pendientes.md`](Ideas-pendientes.md) y el orden de trabajo en [`Plan.md`](Plan.md).
> Última actualización: 23 dic 2026. Aprobada por Fernando.

## 1. Qué es

Un punto de venta para negocios pequeños: vender, cobrar, cuidar el inventario, registrar compras y gastos, y saber cuánto se gana de verdad. Funciona **sin internet**, en Windows y en Android.

**Objetivo:** que alguien que hoy lleva su negocio en un cuaderno pueda usarlo sin capacitación y confiar en sus números.

**Para Fernando** es un proyecto de portafolio y una idea que tiene desde la universidad. Por ahora no se vende.

**En qué será diferente:** es gratis, guarda los datos en el equipo del negocio, maneja dos monedas y está pensado para la pulpería: venta suelta, consumo de la casa y ganancia real.

## 2. Para quién

- **Primer tipo de negocio:** pulpería o tienda de abarrotes.
- **Primer país probable para probar:** Nicaragua. Después, otro país de Latinoamérica o un puesto pequeño cerca de Fernando.
- **Neutral:** lo propio de cada negocio o país se cambia en la configuración, sin modificar el programa.
- **Dispositivos:** tablet Android o Windows, laptop y PC de escritorio, con el dedo o con el mouse.

| Quién lo usa | Qué hace |
| --- | --- |
| Dueño | Todo |
| Cajero | Vende, cobra y hace su corte. Lo demás, según el permiso que le den |

## 3. Principios

1. **La caja siempre cuadra.** Ninguna venta se pierde ni se borra sin rastro.
2. **Funciona completo sin internet.** Tenerlo es un plus: agrega comodidades, pero nunca hace falta para vender.
3. **Rápido.** Cobrar una venta normal toma pocos toques.
4. **Con el dedo o con el mouse**, con las mismas funciones.
5. **Simple primero.** Se ve lo básico; lo avanzado se activa por módulos. Una pulpería no ve pantallas que no usa.
6. **Neutral y adaptable** por configuración.
7. **No exige equipos especiales.**
8. **Los datos son del negocio.** Se quedan en su equipo y se pueden exportar.
9. **Dice la verdad cuando algo falla**, y qué hacer.

## 4. Qué hace la 1.0

Cada módulo indica la fase en que se construye. Todo esto debe estar hecho **antes del piloto (V0.1)**.

### 4.1 Vender y cobrar (fases 1 y 2)
- Productos en cuadrícula con foto y categorías, más un buscador por nombre o código.
- **Varias ventas abiertas a la vez:** un cliente espera y se atiende a otro.
- **Entrada manual:** cobrar algo que no está en el catálogo.
- **Crear un producto en medio de la venta**, solo con nombre y precio.
- Efectivo con botones de billetes frecuentes y cálculo del cambio.
- **Dos monedas:** cobrar en una y dar el cambio en otra. El cambio se da en moneda local, salvo que se elija otra. El dueño escribe el tipo de cambio, y cada venta guarda el que se usó.
- Tarjeta y transferencia como registro, y pago combinado.
- Redondeo del efectivo configurable.
- Cliente y nota en la venta.
- **Toda venta se paga completa al cobrar.** No hay fiado.
- Ticket en pantalla y PDF, para compartir por WhatsApp a mano.
- **Leer códigos de barras con la cámara** de la tablet. El celular como lector del equipo principal llega en la fase 5.

### 4.2 Caja (fase 1)
- Turno con fondo inicial, entradas y salidas de dinero.
- Corte contando billetes y monedas, por moneda. El cajero cuenta **sin ver cuánto debería haber**; la diferencia aparece al terminar. Historial de cortes.

### 4.3 Productos e inventario (fases 1, 2 y 4)
- Alta rápida y alta completa: foto, código, categoría, costo, precio, impuesto, mínimo y ubicación.
- Ver el margen al escribir el precio.
- **Presentaciones:** comprar por caja y vender por unidad, media libra o suelto, con el mismo inventario.
- Productos y servicios. Las recargas de celular se registran como servicio con su ganancia; el programa no las envía.
- Si un producto aparece sin existencias, el programa avisa y deja vender.
- Mermas, ajustes y **consumo de la casa**, para que lo que toma la familia no parezca pérdida.
- Conteo físico guiado.
- Fechas de vencimiento, variantes (talla, color), combos y etiquetas con código para imprimir en hoja normal.

### 4.4 Clientes (fase 3)
- Nombre, teléfono y notas, con su historial de compras. Es opcional: se puede vender sin elegir cliente.
- Sin deudas ni crédito.

### 4.5 Compras, gastos y proveedores (fase 3)
- Compras que suben el inventario y actualizan el costo. Gastos que no lo tocan (luz, alquiler).
- Lo que el negocio debe a sus proveedores.

### 4.6 Usuarios y permisos (fase 2)
- Entrada por PIN **opcional**: si el dueño atiende solo, puede quitarlo.
- Permisos por acción y registro de quién hizo qué.
- Cancelaciones y devoluciones con motivo. Si las pide un cajero, o si quiere dar un descuento, hace falta el PIN del dueño.

### 4.7 Inicio y reportes (fases 2 y 4)
- **Inicio:** ventas de hoy, ganancia, lo que debo a proveedores, productos por acabarse y botones a lo más usado.
- **Ganancia real:** lo vendido, menos el costo de lo vendido, menos los gastos.
- Ventas por día, producto, categoría, forma de pago, cajero y cliente. Valor del inventario y movimientos.
- **Qué comprar:** cuántos días dura cada producto según lo que se vende.
- Exportar a Excel y PDF, también para el contador.

### 4.8 Vender más (fase 4)
- Promociones: descuento por producto, descuento por total, 2x1 y "compra esto, llévate esto", con fechas y días.
- Listas de precios (público, mayoreo) y precio por cantidad.
- Puntos para clientes frecuentes.
- Cotizaciones, pedidos con entrega y apartados. En un apartado, el producto se entrega cuando está pagado completo.
- Catálogo en PDF para compartir por WhatsApp.

### 4.9 Adaptar al negocio (fase 3)
- Nombre, logo, colores, tema Claro u Oscuro, español o inglés, moneda, impuestos, ticket y módulos activos.
- Plantillas de inicio por país y por tipo de negocio.
- Importar productos desde Excel.

### 4.10 Empezar y recibir ayuda (fase 6)
- **Primeros pasos:** lista corta con avance (datos, productos, primera venta, primer corte).
- **Modo práctica:** ventas de mentira que nunca se mezclan con las reales.
- Ayuda en cada pantalla y manual con buscador, sin internet.
- Informe de fallo y sugerencias que el usuario revisa y manda por su cuenta.

### 4.11 Cuidado de los datos (fases 1 y 6)
- Respaldo diario automático, copia a memoria USB o carpeta, y restauración guiada.
- Actualizaciones: el dueño decide cuándo.

### 4.12 Varios equipos en la misma tienda (fase 5)
- Dos o más equipos comparten productos, inventario y ventas por el Wi-Fi del local, **sin internet y sin costo**.
- El dueño ve las ventas desde su tablet dentro de la tienda.
- **El celular Android sirve solo como lector de códigos** para el equipo principal. No tiene la pantalla de venta.

## 5. Qué NO hace la 1.0

- No maneja fiado: ni deudas, ni abonos a cuenta, ni crédito a clientes.
- No procesa tarjetas ni se conecta a terminales de cobro.
- No emite facturas fiscales ni electrónicas.
- No envía recargas ni paga servicios.
- No usa inteligencia artificial ni servicios de pago.
- No incluye lector, impresora de tickets, cajón ni báscula mientras no haya con qué probarlos.
- No tiene licencias, planes ni cobros.
- No funciona en iPad ni iPhone.

## 6. Cómo sabemos que la 1.0 está lista

- [ ] Las ventas de prueba cuadran al centavo en las dos monedas, también después de apagar el equipo a mitad de un cobro.
- [ ] Se restauró un respaldo en otro equipo sin perder nada, también de Windows a Android.
- [ ] Funciona completo sin internet.
- [ ] Mismas funciones y mismos resultados en Windows y Android.
- [ ] Se usa completo solo con el dedo y solo con el mouse.
- [ ] Se ve bien en tablet, laptop y PC, en Claro y Oscuro.
- [ ] Va fluido con 5,000 productos y 100,000 ventas, también en una tablet económica.
- [ ] Cambiar de país o de negocio no requiere tocar el código.
- [ ] 2 o 3 negocios lo usaron unos 15 días y se corrigieron los errores graves.
- [ ] Alguien sin experiencia hizo su primera venta sin ayuda.
- [ ] Revisión de seguridad y de rendimiento hecha.
- [ ] Manual completo, bitácora y release publicados.

## 7. Decisiones abiertas

- Conseguir una tablet Android real antes del piloto. Mientras tanto se prueba en una simulada y en un Galaxy S23.
- Logo. El estilo y el color ya están elegidos: `Diseno/interfaz.html`, en azul marino.