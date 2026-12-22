# A schedule with a seconds field, switched off.
job "ticker" {
  type = "batch"

  periodic {
    crons     = ["*/30 * * * * *"]
    enabled   = false
    time_zone = "UTC"
  }

  group "tick" {
    restart {
      attempts = 0
      mode     = "fail"
    }

    task "tick" {
      driver = "docker"

      config {
        image = "busybox:1.36"
        args  = ["date"]
      }
    }
  }
}
