# Configuración OAuth de Gmail para Coach ISO

La función vive en Firebase Functions y el panel privado `/admin`. No usa contraseñas Gmail ni expone tokens al navegador.

## 1. Google Cloud

1. En el proyecto Google Cloud asociado a Coach ISO, habilitar **Gmail API**.
2. Configurar OAuth consent screen con el dominio autorizado `coach-iso.eu` y los datos reales del responsable de la aplicación.
3. Crear un OAuth Client ID de tipo **Web application**.
4. Añadir como redirect URI autorizada, exactamente:
   `https://coach-iso.eu/api/gmail/callback`
5. Añadir el dominio `https://coach-iso.eu` a los orígenes JavaScript autorizados si la consola lo solicita.
6. Solicitar únicamente el alcance `https://www.googleapis.com/auth/gmail.send` (además de `openid` y `email` para identificar la cuenta).
7. Revisar el estado de publicación/verificación y los requisitos de Google para el alcance solicitado antes de permitir usuarios externos.

## 2. Crear secretos en Firebase

Ejecutar desde la raíz del proyecto Firebase, con el proyecto correcto seleccionado:

```bash
firebase functions:secrets:set GMAIL_CLIENT_ID
firebase functions:secrets:set GMAIL_CLIENT_SECRET
firebase functions:secrets:set GMAIL_REDIRECT_URI
```

Al solicitar `GMAIL_REDIRECT_URI`, introducir:
```
https://coach-iso.eu/api/gmail/callback
```

Generar una clave AES-256 de 32 bytes codificada en base64:
```bash
openssl rand -base64 32
```

Guardar el resultado como secreto:
```bash
firebase functions:secrets:set GMAIL_TOKEN_ENCRYPTION_KEY
```

No incluir estos valores en Git, Vite variables, Firestore cliente, tickets ni mensajes de chat. No reutilizar una clave débil o una contraseña humana.

## 3. Despliegue y conexión

Después de revisar y fusionar el PR, desplegar Functions y Hosting. Abrir `https://coach-iso.eu/admin` con la cuenta superadministradora, entrar en **Correo Gmail**, pulsar **Conectar Gmail** y autorizar la cuenta que enviará las candidaturas.

La cuenta autorizada se guarda por usuario. El refresh token se cifra con AES-256-GCM antes de almacenarse en Firestore; las reglas bloquean toda lectura/escritura cliente de las colecciones OAuth.

## 4. Envíos

- El panel admite hasta 20 destinatarios por lote, con un mensaje individual para cada dirección (no revela las demás direcciones).
- El PDF se valida en el servidor por tipo, firma `%PDF-` y tamaño máximo de 12 MB.
- Cada lote requiere confirmación manual y muestra el resultado por destinatario.
- La auditoría guarda destinatario, asunto, nombre/tamaño del archivo, estado e ID de Gmail; no guarda el contenido del PDF ni el cuerpo del mensaje.

## 5. Comprobación previa a producción

1. Conectar Gmail y comprobar que el panel identifica la cuenta correcta.
2. Enviar primero un correo de prueba a una dirección propia con el currículo PDF.
3. Verificar en Gmail Enviados que el PDF está adjunto y se abre.
4. Solo después introducir los contactos empresariales verificados y confirmar el lote.

**Importante:** no se ha hecho todavía ningún envío ni se ha desplegado este cambio. El proyecto requiere que los secretos OAuth se configuren en Google/Firebase y que el PR pase la compilación y revisión antes de producción.
