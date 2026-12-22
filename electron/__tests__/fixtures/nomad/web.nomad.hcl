job "web" {
  datacenters = ["dc1"]
  type        = "service"
  namespace   = "shop"

  meta {
    owner = "storefront"
  }

  constraint {
    attribute = "${attr.kernel.name}"
    value     = "linux"
  }

  update {
    max_parallel     = 2
    min_healthy_time = "30s"
    canary           = 1
    auto_revert      = true
  }

  group "frontend" {
    count = 3

    network {
      mode = "bridge"

      port "http" {
        to = 8080
      }

      port "metrics" {
        static = 9100
      }

      port "admin" {}
    }

    service {
      name     = "web-frontend"
      port     = "http"
      provider = "nomad"
      tags     = ["traefik.enable=true", "traefik.http.routers.web.rule=Host(`shop.example`)"]

      check {
        type     = "http"
        path     = "/healthz"
        interval = "10s"
        timeout  = "2s"

        check_restart {
          limit = 3
          grace = "45s"
        }
      }
    }

    volume "cache" {
      type      = "host"
      source    = "web-cache"
      read_only = false
    }

    task "migrate" {
      driver = "docker"

      lifecycle {
        hook    = "prestart"
        sidecar = false
      }

      config {
        image   = "ghcr.io/example/shop-migrate:1.4.2"
        command = "migrate"
        args    = ["--to", "latest"]
      }
    }

    task "server" {
      driver = "docker"
      user   = "1000"

      config {
        image      = "ghcr.io/example/shop:1.4.2"
        entrypoint = ["/usr/local/bin/tini", "--"]
        command    = "shop-server"
        args       = ["--listen", ":8080", "--admin", "${NOMAD_PORT_admin}"]
        ports      = ["http", "metrics", "admin"]
        volumes    = ["local/app.conf:/etc/shop/app.conf", "/var/run/docker.sock:/var/run/docker.sock:ro"]

        auth {
          username = "robot"
          password = "example"
        }
      }

      env {
        LOG_LEVEL   = "info"
        DB_PASSWORD = "example"
      }

      template {
        data        = file("conf/app.conf")
        destination = "local/app.conf"
      }

      template {
        data        = <<-EOT
          FEATURE_FLAGS=a,b
          REGION=eu
        EOT
        destination = "secrets/app.env"
        env         = true
      }

      template {
        data        = "upstream {{ env \"NOMAD_ADDR_http\" }};"
        destination = "local/upstream.conf"
        change_mode = "signal"
        change_signal = "SIGHUP"
      }

      volume_mount {
        volume      = "cache"
        destination = "/var/cache/shop"
      }

      resources {
        cpu        = 500
        memory     = 256
        memory_max = 512
      }

      kill_timeout = "20s"
    }
  }
}
