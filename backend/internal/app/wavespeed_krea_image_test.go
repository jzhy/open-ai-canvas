package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

func TestWaveSpeedKreaImageProtocol(t *testing.T) {
	allowLoopbackProviderTest(t)
	archive, err := os.ReadFile("../../../plugin-packages/wavespeed-krea-image.yingce-plugin")
	if err != nil {
		t.Fatal(err)
	}
	center, err := newPluginRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = center.install(archive, "wavespeed-krea-image.yingce-plugin"); err != nil {
		t.Fatal(err)
	}
	for _, references := range []int{0, 2} {
		t.Run(fmt.Sprintf("references-%d", references), func(t *testing.T) {
			creates, polls := 0, 0
			var server *httptest.Server
			server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/api/v3/wavespeed-ai/krea-v2-large/text-to-image":
					creates++
					if r.Method != http.MethodPost || r.Header.Get("Authorization") != "Bearer fixture" {
						t.Error("wrong method or authentication")
					}
					var body map[string]any
					if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
						t.Fatal(err)
					}
					if len(body) != 4 || body["prompt"] != "雨夜街道" || body["aspect_ratio"] != "9:16" || body["creativity"] != "high" {
						t.Errorf("unexpected upstream fields: %+v", body)
					}
					items, ok := body["reference"].([]any)
					if !ok || len(items) != references {
						t.Errorf("references: %+v", body["reference"])
					}
					for _, item := range items {
						reference := item.(map[string]any)
						if reference["image"] != "https://cdn.example/original.png" || reference["strength"] != float64(1) {
							t.Errorf("reference mapping: %+v", reference)
						}
					}
					_, _ = w.Write([]byte(`{"code":200,"data":{"id":"krea-task"}}`))
				case "/api/v3/predictions/krea-task/result":
					polls++
					_, _ = fmt.Fprintf(w, `{"code":200,"data":{"id":"krea-task","status":"completed","outputs":[%q]}}`, server.URL+"/result.png")
				case "/result.png":
					w.Header().Set("Content-Type", "image/png")
					_, _ = w.Write([]byte("fixture-image"))
				default:
					t.Errorf("unexpected request: %s", r.URL.Path)
					http.NotFound(w, r)
				}
			}))
			defer server.Close()
			images := []providerMedia{}
			for index := 0; index < references; index++ {
				images = append(images, providerMedia{URL: "https://cdn.example/original.png"})
			}
			ctx := withProtocolRegistry(context.Background(), center.registrySnapshot())
			_, err := runDeclarativeProtocolTask(ctx, canvasGenerationInput{
				Mode: "image", Prompt: "雨夜街道", ReferenceImages: images,
				Config: providerConfig{BaseURL: server.URL + "/api/v3", APIKey: "fixture", Model: "wavespeed-ai/krea-v2-large/text-to-image", APIFormat: "openai", InterfaceType: "wavespeed-krea-image", Size: "9:16", Count: "1", ImageParameters: map[string]any{"size": "9:16", "count": 1, "creativity": "high"}},
			})
			if err != nil || creates != 1 || polls != 1 {
				t.Fatalf("generation: %v, creates=%d polls=%d", err, creates, polls)
			}
		})
	}
}
