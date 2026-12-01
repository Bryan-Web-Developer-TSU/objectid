# ObjectID

MVP de la entrega. Cada objeto recibe un identificador `OID-XXXXXXXX`. Quien escanea el QR ve el nombre, la marca, el modelo y el estado de la garantía. La factura y el precio no salen en esa ficha.

Los datos viven en memoria. Al cerrar el servidor se borran. Sirve para demostrar el flujo, no para guardar objetos de verdad.

## Correrlo

Hace falta Node.js 24.

```bash
npm ci
npm start
```

Abre http://localhost:3000

1. Crea una cuenta.
2. Registra un objeto. El sistema asigna el ObjectID.
3. Pulsa «Ver QR y ficha pública».
4. Abre el enlace. Esa es la pantalla del escaneo.

`npm test` corre las 19 historias de aceptación.

Release: tag `v1.0.0`.
