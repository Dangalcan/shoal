# A template other jobs are dispatched from.
job "import" {
  type = "batch"

  parameterized {
    payload       = "required"
    meta_required = ["source"]
  }

  group "load" {
    task "load" {
      driver = "docker"

      config {
        image = "ghcr.io/example/importer:1.0"
        args  = ["--file", "${NOMAD_TASK_DIR}/input.csv"]
      }

      dispatch_payload {
        file = "input.csv"
      }
    }
  }
}
