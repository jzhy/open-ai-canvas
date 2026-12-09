package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"yingce/backend/internal/model"
)

func TestWaveSpeedChannelCatalogUsesEndpointID(t *testing.T) {
	payload, err := decodeChannelModelCatalog([]byte(`{"code":200,"message":"success","data":[{"model_id":"openai/gpt-image-2.6-sunburst/edit","name":"GPT Image Sunburst Edit"},{"model_id":"bytedance/seedream-v5.5/edit","name":"Seedream Edit"}]}`), "https://api.wavespeed.ai/api/v3/models", "openai")
	if err != nil || payload.Code == nil || *payload.Code != 0 || len(payload.Data) != 2 {
		t.Fatalf("catalog: %+v %v", payload, err)
	}
	if payload.Data[0].ID != "openai/gpt-image-2.6-sunburst/edit" || payload.Data[0].DisplayName != "GPT Image Sunburst Edit" || payload.Data[0].Name != "" {
		t.Fatalf("endpoint identity lost: %+v", payload.Data[0])
	}
}

func TestWaveSpeedChannelCatalogDoesNotRelaxOtherProviders(t *testing.T) {
	for _, target := range []string{"https://example.com/api/v3/models", "https://api.wavespeed.ai.example.com/api/v3/models", "https://api.wavespeed.ai/v1/models", "http://api.wavespeed.ai/api/v3/models"} {
		payload, err := decodeChannelModelCatalog([]byte(`{"code":200,"data":[{"model_id":"endpoint","id":"original","name":"Original Name"}]}`), target, "openai")
		if err != nil || *payload.Code != 200 || payload.Data[0].ID != "original" || payload.Data[0].Name != "Original Name" {
			t.Fatalf("changed existing parser for %s: %+v %v", target, payload, err)
		}
	}
	for _, body := range []string{`{"code":401,"data":[]}`, `{"code":500,"data":[]}`, `{"code":0,"data":[]}`, `{"data":[]}`} {
		if _, err := decodeChannelModelCatalog([]byte(body), "https://api.wavespeed.ai/api/v3/models", "openai"); err == nil {
			t.Fatalf("accepted WaveSpeed failure: %s", body)
		}
	}
	payload, err := decodeChannelModelCatalog([]byte(`{"code":200,"data":[{"name":"Display name without endpoint"}]}`), "https://api.wavespeed.ai/api/v3/models", "openai")
	if err != nil || firstNonEmpty(payload.Data[0].ID, payload.Data[0].Name) != "" {
		t.Fatalf("display name must not become endpoint ID: %+v %v", payload, err)
	}
	payload, err = decodeChannelModelCatalog([]byte(`{"code":200,"data":[],"has_more":true,"total":20,"complete":false}`), "https://api.wavespeed.ai/api/v3/models", "openai")
	if err != nil || !payload.HasMore || *payload.Total != 20 || *payload.Complete {
		t.Fatalf("pagination checks lost: %+v %v", payload, err)
	}
}

func TestChannelCatalogExistingFormatsRegression(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	svc, _ := newChannelModelTestService(t)
	actor := &model.User{ID: "admin", Role: model.UserRoleAdmin}
	for _, tc := range []struct {
		name, format, body, expected string
		wantError                    bool
	}{
		{"openai", "openai", `{"data":[{"id":"model-b"},{"id":"model-a"},{"id":"model-a"}]}`, "model-a,model-b", false},
		{"openai-zero", "openai", `{"code":0,"data":[{"id":"model-a"}]}`, "model-a", false},
		{"openai-name", "openai", `{"data":[{"name":"named-model"}]}`, "named-model", false},
		{"openai-error", "openai", `{"code":200,"data":[{"id":"model-a"}]}`, "", true},
		{"openai-no-endpoint", "openai", `{"data":[{"model_id":"endpoint"}]}`, "", true},
		{"openai-incomplete", "openai", `{"data":[{"id":"model-a"}],"complete":false}`, "", true},
		{"gemini", "gemini", `{"models":[{"name":"models/gemini-test"}]}`, "gemini-test", false},
		{"gemini-error", "gemini", `{"code":200,"models":[{"name":"models/gemini-test"}]}`, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.format == "gemini" {
					if r.URL.Path != "/v1beta/models" || r.Header.Get("x-goog-api-key") != "fixture" {
						t.Errorf("Gemini request changed: %s", r.URL.Path)
					}
				} else if r.URL.Path != "/v1/models" || r.Header.Get("Authorization") != "Bearer fixture" {
					t.Errorf("OpenAI request changed: %s", r.URL.Path)
				}
				_, _ = w.Write([]byte(tc.body))
			}))
			defer server.Close()
			items, err := svc.FetchChannelModels(context.Background(), actor, ChannelModelsRequest{BaseURL: server.URL, APIKey: "fixture", APIFormat: tc.format})
			if (err != nil) != tc.wantError || (!tc.wantError && strings.Join(items, ",") != tc.expected) {
				t.Fatalf("catalog: %v %v", items, err)
			}
		})
	}
}

func TestChannelCatalogGeminiPaginationRegression(t *testing.T) {
	t.Setenv("CANVAS_ALLOWED_PRIVATE_UPSTREAM_HOSTS", "127.0.0.1")
	svc, _ := newChannelModelTestService(t)
	requests := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests++
		if r.Header.Get("x-goog-api-key") != "fixture" || r.URL.Path != "/v1beta/models" {
			t.Errorf("Gemini request changed: %s", r.URL.Path)
		}
		if requests == 1 {
			_, _ = w.Write([]byte(`{"models":[{"name":"models/first"}],"nextPageToken":"second-page"}`))
			return
		}
		if r.URL.Query().Get("pageToken") != "second-page" {
			t.Errorf("missing page token: %s", r.URL.RawQuery)
		}
		_, _ = w.Write([]byte(`{"models":[{"name":"models/second"}]}`))
	}))
	defer server.Close()
	items, err := svc.FetchChannelModels(context.Background(), &model.User{ID: "admin"}, ChannelModelsRequest{BaseURL: server.URL, APIKey: "fixture", APIFormat: "gemini"})
	if err != nil || strings.Join(items, ",") != "first,second" || requests != 2 {
		t.Fatalf("Gemini pages: %v %v %d", items, err, requests)
	}
}
