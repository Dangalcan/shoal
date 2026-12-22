job "node-agent" {
  type = "system"

  group "agent" {
    network {
      port "status" {
        static = 9273
      }
    }

    task "agent" {
      driver = "docker"

      config {
        image        = "ghcr.io/example/agent:0.9"
        privileged   = true
        network_mode = "host"
      }
    }

    task "collector" {
      driver = "exec"

      config {
        command = "/usr/local/bin/collector"
        args    = ["--once"]
      }
    }
  }
}
