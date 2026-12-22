# Two groups: an API with several tasks and checks, and a database with a
# volume per allocation.
job "Store_API" {
  type     = "service"
  priority = 70

  meta {
    team = "payments"
  }

  constraint {
    operator = "distinct_hosts"
    value    = "true"
  }

  affinity {
    attribute = "${node.datacenter}"
    value     = "dc1"
    weight    = 50
  }

  update {
    max_parallel      = 0
    progress_deadline = "15m"
    stagger           = "45s"
  }

  reschedule {
    attempts  = 5
    interval  = "1h"
    unlimited = false
  }

  group "api" {
    count = 2

    constraint {
      attribute = "${attr.cpu.arch}"
      value     = "arm64"
    }

    constraint {
      attribute = "${meta.rack}"
      operator  = "regexp"
      value     = "r[0-9]+"
    }

    network {
      mode = "bridge"

      port "http" {
        to = 3000
      }

      port "grpc" {
        to = 9090
      }
    }

    service {
      name = "store-${TASKGROUP}"
      port = "http"

      check {
        type     = "http"
        path     = "/ready"
        protocol = "https"
        method   = "POST"
        interval = "5s"
        timeout  = "1s"

        header {
          X-Probe = ["shoal"]
        }

        success_before_passing   = 2
        failures_before_critical = 4
        tls_skip_verify          = true
      }

      check {
        type     = "tcp"
        interval = "15s"
        timeout  = "3s"
      }
    }

    service {
      name = "store-grpc"
      port = "grpc"

      check {
        type         = "grpc"
        grpc_service = "store.Health"
        task         = "worker"
        interval     = "20s"
        timeout      = "5s"
      }
    }

    task "wait-for-db" {
      driver = "docker"

      lifecycle {
        hook    = "prestart"
        sidecar = false
      }

      config {
        image   = "busybox:1.36"
        command = "sh"
        args    = ["-c", "until nc -z db 5432; do sleep 1; done"]
      }

      resources {
        cpu    = 50
        memory = 32
      }
    }

    task "log-shipper" {
      driver = "docker"

      lifecycle {
        hook    = "prestart"
        sidecar = true
      }

      config {
        image = "ghcr.io/example/shipper:3.1"
        args  = ["--from", "${NOMAD_ALLOC_DIR}/logs", "--pod", "${NOMAD_ALLOC_NAME}"]
      }
    }

    task "server" {
      driver = "docker"
      user   = "node"

      config {
        image       = "ghcr.io/example/store-api:2.3.0"
        ports       = ["http"]
        work_dir    = "/srv/app"
        force_pull  = true
        cap_add     = ["net_bind_service"]
        cap_drop    = ["all"]
        extra_hosts = ["legacy-db:10.0.0.7"]
        dns_servers = ["10.0.0.2"]
        shm_size    = 134217728

        labels {
          tier = "backend"
        }
      }

      env {
        PUBLIC_URL = "http://${NOMAD_ADDR_http}"
        NODE_NAME  = "${node.unique.name}"
        TEAM       = "${NOMAD_META_team}"
      }

      template {
        data        = "LOG_FORMAT=json\nnot a variable\n# comment\nexport TRACE=\"on\"\n"
        destination = "local/app.env"
        env         = true
      }

      template {
        data        = "certificate goes here\n"
        destination = "secrets/server.pem"
        perms       = "0600"
      }

      restart {
        attempts = 10
        interval = "5m"
        delay    = "10s"
        mode     = "delay"
      }

      kill_signal = "SIGINT"

      resources {
        cores  = 2
        memory = 1024
      }
    }

    task "worker" {
      driver = "podman"

      config {
        image      = "ghcr.io/example/store-worker:2.3.0"
        entrypoint = "/worker"
        ports      = ["grpc"]
        tty        = true
      }

      service {
        name = "store-worker"

        check {
          type     = "script"
          command  = "/worker"
          args     = ["--health"]
          interval = "30s"
          timeout  = "10s"
        }
      }
    }

    task "announce" {
      driver = "docker"

      lifecycle {
        hook = "poststart"
      }

      config {
        image = "curlimages/curl:8.10.1"
        args  = ["-fsS", "http://hooks.example/started"]
      }
    }
  }

  group "db" {
    count = 3

    volume "data" {
      type            = "csi"
      source          = "store-data"
      per_alloc       = true
      access_mode     = "single-node-writer"
      attachment_mode = "file-system"
    }

    volume "backups" {
      type            = "csi"
      source          = "store-backups"
      read_only       = true
      access_mode     = "multi-node-reader-only"
      attachment_mode = "file-system"
    }

    network {
      port "pg" {
        static = 5432
      }
    }

    service {
      name     = "db"
      port     = "pg"
      provider = "nomad"
    }

    task "postgres" {
      driver = "docker"

      config {
        image = "postgres:17"
        ports = ["pg"]
      }

      env {
        POSTGRES_PASSWORD = "example"
      }

      volume_mount {
        volume      = "data"
        destination = "/var/lib/postgresql/data"
      }

      volume_mount {
        volume      = "backups"
        destination = "/backups"
        read_only   = true
      }

      resources {
        cpu    = 1000
        memory = 2048
      }
    }
  }
}
