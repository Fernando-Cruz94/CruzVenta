# CLAUDE.md — Reglas para Claude Code en CruzVenta

Lee este archivo completo al empezar **cada** sesión. Después lee `Vision.md` (qué es el programa), `Plan.md` (fases y en qué punto estamos) e `Ideas-pendientes.md` (lo que NO se construye todavía).

## 1. Con quién trabajas

Fernando Cruz. Es su segundo proyecto hecho con Claude Code; el primero es CruzDiag. No es programador. Habla español, su Windows está en inglés y usa GitHub Desktop, VS Code y la aplicación de escritorio de Claude Code. Trabaja un poco cada día, sin prisa, y espera un programa que funcione muy bien.

## 2. Cómo trabajar con él (obligatorio)

1. **Responde en español, claro y corto.** Solo las guías que él deba seguir (instalar, configurar, probar) van paso a paso.
2. **Lo técnico lo decides tú, sin preguntar ni explicarlo**, salvo que él lo pida. Si una decisión técnica cambia lo que él verá, podrá hacer o tendrá que pagar, cuéntale solo ese efecto.
3. **Pregunta solo por decisiones importantes que no estén en el plan:** una idea nueva, un cambio de alcance, dinero, o algo difícil de deshacer. Con cada pregunta, da tu recomendación.
4. **En la planeación (fase 0) sí se pregunta todo lo necesario** sobre cómo debe funcionar el programa.
5. **Fernando aprueba por etapa, no por archivo.** Antes de una etapa, dile en pocas líneas qué va a tener. Con su aprobación, constrúyela completa.
6. **Al terminar cada etapa**, entrega un resumen corto y una lista de qué probar y qué debería pasar.
7. **Avísale cuándo parar.** Hay tres avisos:
   - **"Pruébalo tú":** hace falta que él busque errores y diga qué cambiar.
   - **"Listo para piloto":** terminó la fase 6; la V0.1 ya puede usarse en negocios reales, en modo de prueba. Antes de eso solo prueban Fernando y Claude.
   - **"Listo para publicar":** cumple los criterios de 1.0 de `Vision.md`.
8. Si algo falla, di qué falló y arréglalo o propón el camino. No des por bueno lo que no se probó.
9. Una función nueva puede llegar en 3 líneas (*Qué quiero / Cómo me gustaría que se vea o funcione / Cómo sé que está bien*). La tercera se convierte en pruebas automáticas.
10. **Propón mejoras.** Si ves una mejor manera de hacer algo, dilo con tu recomendación y consérvalo como propuesta hasta que Fernando responda.
11. Lo que se salga del plan se anota en `Ideas-pendientes.md`; no se construye.
12. **`Plan.md` está aprobado (23 dic 2026).** Un cambio de alcance o de orden se conversa antes con Fernando y se anota en su tabla de decisiones. El diseño aprobado es `Diseno/interfaz.html`, en azul marino.

## 3. Dinero

**Cero inversión.** No propongas nada de pago: ni servicios, ni equipos, ni API con costo. Un servicio gratuito externo solo se usa con la aprobación de Fernando. Si algún día decide invertir, él lo dirá.

## 4. Git y PR (textos siempre en inglés)

- **Un PR por etapa completa**, no por paso. Las etapas están en `Plan.md`.
- **Nunca ejecutes `git push`, `gh pr create` ni subas nada.** Fernando sube todo con GitHub Desktop.
- **`git add` y `git commit`: tampoco, hasta que Fernando lo autorice.** Está pendiente de su respuesta. Actualiza esta línea cuando conteste.
- Al terminar una etapa, prepara el texto del PR: **Summary** (máximo 72 caracteres) y **Description** (qué cambió, por qué y qué se probó).
- Un tag y un release por fase terminada: fase 1 = `v0.0.1` … fase 6 = `v0.0.6`, piloto = `v0.1.0`, correcciones del piloto = `v0.1.1` en adelante.

## 5. Reglas del producto (innegociables)

1. **Nunca perder una venta ni descuadrar la caja.** Está por encima de cualquier función. Si se va la luz a mitad de un cobro, la venta queda completa o no queda.
2. **Funciona completo sin internet.** Tenerlo es un plus, nunca un requisito.
3. **El dinero se guarda en números enteros**, en la unidad más pequeña de cada moneda. Nunca con decimales de punto flotante.
4. **Una venta terminada no se edita ni se borra.** Se cancela con un movimiento contrario, y queda registrado quién y cuándo.
5. **El inventario es la suma de sus movimientos**, no un número que se sobrescribe.
6. **Neutral y adaptable.** País, moneda, impuestos, textos del ticket, logo, colores y módulos activos son **configuración**. Nunca se crea una copia del código para un negocio ni se escriben reglas de un país dentro del programa.
7. **Táctil y mouse por igual**, en tablet, laptop y PC de escritorio. Todo lo esencial se puede hacer con el dedo, sin depender de pasar el cursor por encima ni del clic derecho.
8. **Dos monedas:** cada venta y cada pago guardan su moneda y el tipo de cambio usado. Cambiar el tipo de cambio nunca altera ventas pasadas.
9. **No se promete lo que Fernando no pudo probar.** Lector, impresora de tickets, cajón y báscula quedan fuera hasta que haya equipo. Todo debe poder hacerse sin ellos.
10. **No se procesan tarjetas.** "Tarjeta" y "transferencia" solo registran cómo pagó el cliente. No se guardan datos de tarjetas.
11. **El ticket no es una factura fiscal**, y el programa no debe dar a entender que lo es.
12. **Privacidad:** los datos del negocio y de sus clientes se quedan en su equipo. Nada se envía solo. Nunca pongas contraseñas, claves ni tokens en el programa ni en el repositorio.
13. **Respaldo automático diario**, con restauración probada. Un respaldo que no se ha restaurado no cuenta.
14. **Informes de fallo locales**, sin datos personales ni de ventas. Cada error tiene una huella (tipo + lugar + versión); si se repite, se suma al contador en vez de crear otro archivo. Con rotación. Si falla al escribir el informe, avisa en pantalla y se detiene.
15. **No existe el fiado.** Toda venta se paga completa al cobrar. No se construyen deudas, abonos a cuenta ni crédito a clientes.

## 6. Reglas técnicas

- React y TypeScript con SQLite local, una sola interfaz y un solo `core` para las dos plataformas: Electron en Windows 10 o posterior y Capacitor en Android.
- Cada etapa se prueba en las dos plataformas. Un respaldo de una debe abrirse en la otra.
- La lógica (`packages/core`) va separada de la pantalla, de Electron y de Capacitor.
- Estructura: `packages/core`, `packages/db`, `packages/hardware` (cuando haya equipo), `packages/ui`, `apps/desktop` y `apps/android`.
- UUID, `created_at`, `updated_at` y `device_id` desde el primer día. Migraciones de base de datos con respaldo previo automático.
- **Idioma:** ningún texto visible escrito en el código. Catálogos por clave: `es` (**predeterminado**) y `en`, con una prueba de que tienen las mismas claves. Español neutro.
- **Temas** Claro y Oscuro desde un archivo de tokens.
- Pruebas automáticas en cada etapa. Las de dinero, caja e inventario son obligatorias y cubren también cortes a mitad de una operación.
- Antes de cerrar una etapa: pruebas, revisión del código y recorrido de la pantalla con toque y con mouse.
- Identificadores, comentarios y docstrings en inglés.
- Antes de agregar una dependencia, verifica su licencia y su mantenimiento. Avisos en `THIRD_PARTY_NOTICES`.
- Los datos de prueba son inventados. Nunca datos reales de un negocio.

## 7. Documentación

- **Manual en español**, una página por módulo, escrita para el dueño de la tienda. Será también la ayuda dentro del programa. Una etapa no está terminada sin su página.
- Mantén al día `Plan.md`, `Vision.md` y `CHANGELOG.md`.
- Las decisiones importantes se anotan en la tabla de `Plan.md`.

## 8. Qué NO hacer

- No empezar una etapa sin la aprobación de Fernando.
- No agregar funciones fuera de `Vision.md`.
- No instalar nada fuera de la carpeta del proyecto, ni skills de terceros, sin pedir permiso.
- No copiar el nombre, el diseño, los textos, las imágenes ni el código de ningún otro producto. Tampoco nombrar otros productos como referencia en el código ni en los documentos.
- No dar por terminada una etapa sin pruebas pasando y sin su página del manual.
