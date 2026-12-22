# Runs once on every node.
job "cleanup" {
  type = "sysbatch"

  group "sweep" {
    task "sweep" {
      driver = "raw_exec"

      config {
        command = "/usr/local/bin/sweep"
        args    = ["--older-than", "7d"]
      }
    }
  }
}
