# Defectos conocidos

Defectos observados que se decidió no corregir por ahora, con la regla para convivir con ellos y el criterio para volver a abrirlos.

## D-57P01: excepción sin capturar al cerrar los tests de integración

**Estado:** abierto, sin causa confirmada y sin arreglo. No se modificó el cierre de los tests.

### Síntoma

El trabajo "Tests de integración (PostgreSQL real)" del CI termina en fallo aunque **todos los tests pasan**. El log muestra:

```
Vitest caught 1 unhandled error during the test run.
Uncaught Exception
error: terminating connection due to administrator command
Serialized Error: { severity: 'FATAL', code: '57P01', ... }
This error originated in "src/modules/auth/auth.int.test.ts" test file.
Tests  55 passed (55)
Errors  1 error
```

### Frecuencia observada

| Condición | Corrida | Fallos |
|---|---|---|
| Sin instrumentación, rama del #19 (`734c40f`) | [42535106560](https://github.com/SMateo004/SIRE/actions/runs/42535106560) | **2 de 12**: intentos [1](https://github.com/SMateo004/SIRE/actions/runs/42535106560/attempts/1) y [5](https://github.com/SMateo004/SIRE/actions/runs/42535106560/attempts/5) |
| Con instrumentación, `diag/57p01` (`9a7a724`) | [42540363425](https://github.com/SMateo004/SIRE/actions/runs/42540363425) | **0 de 20** |

La diferencia puede ser azar: una prueba exacta de Fisher da p ≈ 0,13. No se sabe si la instrumentación altera el fallo.

### Hipótesis sin confirmar

`pool.end()` puede terminar antes de que se cierren los sockets. El test para el contenedor enseguida (`auth.int.test.ts`, `afterAll`), PostgreSQL recibe SIGINT y corta las conexiones que sigan abiertas con 57P01. El pool del test no tiene listener de `error`, y Node convertiría ese evento en excepción sin capturar. El pool de la app sí lo tiene.

**Descartado:** que tener sockets abiertos al parar el contenedor baste para provocar el error. Los hubo en las 20 corridas instrumentadas, en todos los pools, sin ningún error.

**Sin determinar:** de qué pool sale el error, porque ningún fallo se capturó con instrumentación, y por qué solo se vio en `auth.int`, si `cli.int` y `audit.int` cierran igual.

### Regla de relanzamiento

1. **Leer el log antes de relanzar.**
2. Solo se relanza si se cumplen las dos condiciones:
   - el error es 57P01, con el texto del síntoma;
   - todos los tests están en verde.
3. Se anota en el registro de abajo.

Cualquier otro fallo se investiga: no se relanza para ponerlo en verde.

### Criterio de reapertura

Se reabre con **3 fallos más** registrados, en cualquier rama, contados desde esta nota. Los 2 fallos de la tabla de frecuencia no cuentan.

Al reabrir se investiga con una instrumentación como la de `diag/57p01`.

### Registro de relanzamientos

| Fecha | Rama y commit | Enlace al intento que falló | Log leído por | ¿Tests en verde? |
|---|---|---|---|---|
| | | | | |
