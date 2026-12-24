# CruzVenta — Plan

> Qué es el producto: [`Vision.md`](Vision.md). Lo que queda fuera: [`Ideas-pendientes.md`](Ideas-pendientes.md).
> Última actualización: 23 dic 2026.
> **Aprobado por Fernando el 23 dic 2026.** Los cambios importantes se conversan y se anotan en la sección 3.

## 1. Dónde estamos

**Etapa 1A construida (23 dic 2026).** Falta que Fernando la pruebe y la suba. Después sigue la 1B.

- [x] Primera ronda: país, negocio, equipos, dinero y objetivo.
- [x] Adaptar los documentos.
- [x] Elegir el nombre: CruzVenta.
- [x] Segunda ronda: cómo funciona la tienda (cobro, caja, permisos).
- [x] Primeras propuestas de interfaz: `Diseno/propuestas.html`.
- [x] Fernando elige el estilo: mezcla de A y C.
- [x] Dibujar las pantallas principales con ese estilo: `Diseno/interfaz.html`.
- [x] Fernando elige el color principal: azul marino.
- [x] Fernando aprueba el plan.

## 2. Cómo trabajamos

1. Claude presenta la etapa en pocas líneas y Fernando la aprueba.
2. Claude la construye completa, con sus pruebas, sin preguntas técnicas.
3. Claude entrega un resumen corto y la lista de qué probar.
4. Fernando prueba y da su opinión; Claude corrige.
5. Un solo PR por etapa. Fernando lo sube con GitHub Desktop.

Claude interrumpe solo por una decisión importante que no esté en este plan. Si ve una mejor manera de hacer algo, la propone y se conversa.

## 3. Decisiones tomadas

| Fecha | Tema | Decisión |
| --- | --- | --- |
| 23 dic 2026 | Nombre | CruzVenta |
| 23 dic 2026 | Objetivo | Portafolio y piloto. No se vende por ahora |
| 23 dic 2026 | Negocio | Pulpería o abarrotes primero |
| 23 dic 2026 | País | Neutral. Primera prueba probable en Nicaragua |
| 23 dic 2026 | Adaptación | Por configuración, sin copias del código por negocio |
| 23 dic 2026 | Dispositivos | Windows y Android desde la fase 1; táctil y mouse |
| 23 dic 2026 | Cámara | Se usa como lector de códigos de barras |
| 23 dic 2026 | Monedas | Dos a la vez, desde la primera venta |
| 23 dic 2026 | Equipos | Lector, impresora, cajón y báscula, pendientes hasta poder probarlos |
| 23 dic 2026 | Dinero | Cero inversión |
| 23 dic 2026 | Decisiones técnicas | Las toma Claude sin consultar |
| 23 dic 2026 | PR | Un PR por etapa completa |
| 23 dic 2026 | Repositorio | Público |
| 23 dic 2026 | Fiado | **No existe en CruzVenta.** Toda venta se paga completa |
| 23 dic 2026 | Internet | No hace falta; tenerlo es un plus |
| 23 dic 2026 | Celular | Solo como lector de códigos |
| 23 dic 2026 | Sin existencias | Avisa y deja vender |
| 23 dic 2026 | Cancelar y descontar | El cajero necesita el PIN del dueño |
| 23 dic 2026 | Corte | El cajero cuenta sin ver lo esperado |
| 23 dic 2026 | Cambio | En moneda local, salvo que se elija otra |
| 23 dic 2026 | PIN | Opcional si el dueño atiende solo |
| 23 dic 2026 | Interfaz | Mezcla de A y C: venta siempre visible a la derecha, menú a la izquierda, categorías grandes de colores y productos con foto |
| 23 dic 2026 | Color principal | Azul marino. Cada negocio podrá cambiarlo |
| 23 dic 2026 | Plan | Aprobado |
| 23 dic 2026 | Etapa 1A | Aprobada |
| 23 dic 2026 | Equipo de prueba | Tablet simulada en la PC y un Galaxy S23, solo para probar |
| 23 dic 2026 | Piloto | En la V0.1, con todo lo planeado ya construido. Antes prueban Fernando y Claude |

## 4. Hoja de ruta

Cada fase termina con un criterio, no con una fecha. Cada letra es una etapa y un PR. Todo se prueba en Windows y en Android.

| Fase | Versión | Resultado | Quién prueba |
| --- | --- | --- | --- |
| 0 | — | Plan y diseño aprobados | Fernando |
| 1 | V0.0.1 | Venta mínima | Fernando y Claude |
| 2 | V0.0.2 | Operación diaria | Fernando y Claude |
| 3 | V0.0.3 | Negocio real | Fernando y Claude |
| 4 | V0.0.4 | Vender más | Fernando y Claude |
| 5 | V0.0.5 | Varios equipos | Fernando y Claude |
| 6 | V0.0.6 | Fácil y confiable | Fernando y Claude |
| 7 | **V0.1** | **Piloto** | 2 o 3 negocios |
| Después | V1.0 | Lo aprendido, ya corregido | Todos |

Las correcciones del piloto salen como V0.1.1, V0.1.2 y así.

### Fase 1 — Venta mínima (V0.0.1)
- [ ] **1A.** Base del programa en Windows y Android, datos del negocio (monedas e impuestos) y productos con foto.
- [ ] **1B.** Venta: cuadrícula, buscador, varias ventas abiertas, entrada manual y cobro en efectivo con dos monedas.
- [ ] **1C.** Caja: turno, entradas, salidas y corte. Respaldo con restauración y primeros instaladores.

**Aviso "Pruébalo tú".** Lista cuando 50 ventas de prueba cuadran al centavo en las dos monedas, también con un apagado a mitad de un cobro.

### Fase 2 — Operación diaria (V0.0.2)
- [ ] **2A.** Inventario: movimientos, presentaciones (caja, unidad, suelto), consumo de la casa, conteo y cámara de la tablet como lector.
- [ ] **2B.** Usuarios con PIN opcional, permisos, cancelaciones, devoluciones y registro de quién hizo qué.
- [ ] **2C.** Tarjeta, transferencia y pago combinado; ticket en PDF para compartir; pantalla de Inicio y reportes básicos.

**Aviso "Pruébalo tú".** Lista cuando Fernando simula un día completo de tienda, con dueño y cajero, y todo cuadra.

### Fase 3 — Negocio real (V0.0.3)
- [ ] **3A.** Compras, gastos, proveedores, cuentas por pagar y ganancia real.
- [ ] **3B.** Clientes con historial, e importar y exportar en Excel.
- [ ] **3C.** Logo, colores, idiomas, módulos y plantillas por país.

**Aviso "Pruébalo tú".** Lista cuando se puede preparar el programa para dos negocios distintos, de dos países, solo con la configuración.

### Fase 4 — Vender más (V0.0.4)
- [ ] **4A.** Promociones, listas de precios y precio por cantidad.
- [ ] **4B.** Vencimientos, variantes, combos, etiquetas y catálogo en PDF.
- [ ] **4C.** Cotizaciones, pedidos, apartados y puntos.
- [ ] **4D.** Reportes completos y "Qué comprar".

**Aviso "Pruébalo tú"** en cada etapa. Lista cuando ninguna promoción, apartado o precio especial descuadra la caja ni el inventario.

### Fase 5 — Varios equipos (V0.0.5)
- [ ] **5A.** Varios equipos en la misma tienda por Wi-Fi, sin internet, y celular Android como lector de códigos.
- [ ] **5B.** Opcional: solo si hay una forma gratuita y segura, y Fernando lo aprueba. Avisos, ver el negocio desde fuera y sucursales.

**Aviso "Pruébalo tú"** con dos equipos vendiendo a la vez. Lista cuando ninguno pierde ventas al apagar el Wi-Fi.

### Fase 6 — Fácil y confiable (V0.0.6)
- [ ] **6A.** Primeros pasos, modo práctica, manual dentro del programa, actualizaciones e informe de fallos.
- [ ] **6B.** Ensayo general: revisión de seguridad y rendimiento, y una semana simulada de tienda hecha por Fernando con ayuda de Claude.

**Aviso "Listo para piloto"** cuando la semana simulada cuadra completa y no quedan errores graves.

### Fase 7 — Piloto (V0.1)
- [ ] **7A.** Fernando busca 2 o 3 negocios y lo usan unos 15 días. Se recogen errores, mejoras e ideas, y se corrige.

Los primeros días, cada negocio anota también como lo hace hoy, para comparar y no arriesgar sus cuentas.

### Después del piloto — V1.0
Se decide con lo aprendido: qué se corrige, qué se agrega y qué sobra. Incluye la demostración con datos inventados y la presentación para el portafolio.

**Aviso "Listo para publicar"** cuando se cumpla la lista de `Vision.md`, sección 6.

### Bloque aparte — Equipos
Lector, impresora de tickets, cajón y báscula. Entra en cualquier momento a partir de la fase 2, **cuando Fernando tenga con qué probar**. Cada equipo se agrega por separado.

## 5. Riesgos conocidos

- **Windows y Android a la vez** duplican las pruebas. Por eso los dos entran desde la fase 1 y comparten casi todo el programa.
- **Instalar en Android sin la tienda de Google:** publicar en ella cuesta dinero, así que se instalará con un archivo. Hay que comprobar las reglas vigentes de Google antes de la etapa 1C.
- **Avisos de Windows** al instalar un programa sin firma digital. La firma cuesta dinero, así que se explicará en el manual.
- **Todavía no hay negocios para el piloto.** Conviene ir hablando con conocidos desde la fase 5.
- **Perder datos de un negocio:** por eso el respaldo está desde la fase 1.
- **Facturación e impuestos** cambian en cada país. El programa solo da un comprobante, y cada negocio sigue cumpliendo sus reglas como hoy.
- **El piloto llega con todo construido**, así que algún módulo podría necesitar cambios grandes. Para reducirlo, cada fase termina con una simulación de tienda, y conviene enseñarle el programa a algún comerciante antes, aunque no lo use.
