job "report" {
  type = "batch"

  periodic {
    crons            = ["0 3 * * *", "30 15 * * 1-5"]
    time_zone        = "Europe/Madrid"
    prohibit_overlap = true
  }

  group "run" {
    count = 2

    task "build" {
      driver = "docker"

      config {
        image   = "ghcr.io/example/report:2.0"
        command = "report"
        args    = ["--out", "${NOMAD_TASK_DIR}/report.csv"]
      }
    }
  }
}
