job "minimal" {
  group "app" {
    task "app" {
      driver = "docker"

      config {
        image = "nginx:1.27-alpine"
      }
    }
  }
}
