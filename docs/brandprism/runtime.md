# BrandPrism Runtime Profiles

**Last Updated:** December 15, 2026

See [large libraries](performance.md) for search, batch updates, preview storage and repeatable benchmarks.

Build from the repository root. These profiles apply to source builds of the BrandPrism container. The installer continues to use its published, pinned image until a new release is signed.

```sh
docker build -f docker/brandprism/Dockerfile -t brandprism:lean .
sh scripts/test/brandprism-runtime.sh brandprism:lean lean

docker build -f docker/brandprism/Dockerfile --build-arg BRANDPRISM_INFERENCE=full -t brandprism:full .
sh scripts/test/brandprism-runtime.sh brandprism:full full
```

| Profile | Go build tags | Native inference |
| --- | --- | --- |
| `lean` (default) | `sqlite_fts5,no_tensorflow` | Omits the native TensorFlow libraries. FaceNet cannot run and no alternative embeddings are substituted. |
| `full` | `sqlite_fts5` | Includes the TensorFlow runtime for existing FaceNet libraries. |

Both images keep SQLite full-text search support, FFmpeg, ExifTool, ONNX support, remote vision, the license and notices. The Compose defaults keep face recognition and local classification disabled. A full build still requires the relevant model files and explicit runtime configuration. Preserve the original embedding model when an existing library relies on it. Keep the corresponding source archive with every distributed build.

The smoke check uses a fresh in-memory library, a read-only root filesystem and no external network. It verifies the media tools, dynamic links, notices, non-root user, browser entry point, status endpoint and anonymous API denials. It reports one idle sample after startup. Size a deployment with real uploads, conversions, search and indexing under load.

## Optional Shared Captions

A separate gateway can run one inference service for several libraries. The [example profile](shared-vision.yml) sends resized photo inputs and prompts to an Ollama-compatible `POST /api/generate` endpoint with a bearer token. It requests the `brandprism-caption:latest` model for newly indexed photos. General DAM documents and historical photos are outside this automatic run mode.

Enable only after approval to send image data to the gateway. The gateway must enforce TLS, authenticate a unique token for each library, restrict the allowed model and rate-limit requests. Keep input data out of logs, caches shared between libraries and model training. A raw unauthenticated model server cannot enforce this boundary.

For a source-based Compose deployment, create a private `compose.vision.yaml` beside `compose.brandprism.yaml`. Replace the URL and token path with your own trusted values. The token file must be readable by UID 10001. Keep credentials outside the checkout. The two mounted files are read-only.

```yaml
services:
  app:
    environment:
      PHOTOPRISM_VISION_YAML: /run/vision.yml
      BRANDPRISM_VISION_URL: https://vision.example.org
      OLLAMA_API_KEY_FILE: /run/vision-token
    volumes:
      - ./docs/brandprism/shared-vision.yml:/run/vision.yml:ro
      - /etc/brandprism/vision-token:/run/vision-token:ro
```

```sh
docker compose -f compose.brandprism.yaml -f compose.vision.yaml up --build -d
```

Use a trusted HTTPS origin without a trailing slash. For a private certificate authority, mount its certificate bundle read-only and set `SSL_CERT_FILE` to its path. Recreate the app after token rotation. Verify a synthetic newly indexed photo against the gateway before approving customer traffic. To disable the integration, revoke the token and recreate the app using only `compose.brandprism.yaml`. Existing captions remain in the library.
